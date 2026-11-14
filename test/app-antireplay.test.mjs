import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.mjs';
import { createFakeAlipay } from '../server/alipay/fake.mjs';
import { createMemoryOrders } from '../server/orders-memory.mjs';
import { createPricing } from '../server/pricing.mjs';

function buildApp(overrides = {}) {
  const alipay = overrides.alipay || createFakeAlipay();
  const orders = overrides.orders || createMemoryOrders();
  const pricing = overrides.pricing || createPricing({ general: '0.05', cnTech: '0.10', enTech: '0.10' });
  let now = overrides.now ?? 1_000_000;
  const clock = overrides.clock || { now: () => now };
  const ratelimit = overrides.ratelimit || { check: () => true };
  const searchCalls = [];
  const searchFn = overrides.search || (async (q, opts) => { searchCalls.push({ q, opts }); return { route: ['bocha'], results: [{ source: 'bocha', title: 'T', url: 'http://x', snippet: 'S' }] }; });
  const app = createApp({ search: searchFn, alipay, orders, pricing, clock, ratelimit, serviceId: 'SERVICE_1' });
  return { app, alipay, orders, pricing, clock, ratelimit, searchCalls, setNow: (v) => { now = v; } };
}

function buildProof({ tradeNo = 'TRADE_1', paymentProof = 'proof-xyz', clientSession = 'session-abc' } = {}) {
  return Buffer.from(JSON.stringify({ protocol: { payment_proof: paymentProof, trade_no: tradeNo }, method: { client_session: clientSession } })).toString('base64');
}

function okVerify(amount = '0.05') {
  return (params) => ({ active: true, amount, outTradeNo: params.outTradeNo, tradeNo: params.tradeNo, resourceId: 'R1' });
}

test('test 2: repeated no-proof request for same query reuses order, precreate not called again', async () => {
  const { app, alipay } = buildApp();
  const r1 = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const r2 = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  assert.equal(r1.status, 402);
  assert.equal(r2.status, 402);
  assert.equal(alipay.precreateCallCount, 1);
  assert.equal(JSON.parse(r1.body).out_trade_no, JSON.parse(r2.body).out_trade_no);
});

test('test 5: same proof used twice -> second is 402, search called once', async () => {
  const alipay = createFakeAlipay({ onVerify: okVerify() });
  const { app, searchCalls } = buildApp({ alipay });
  const first402 = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = buildProof();

  const r1 = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  const r2 = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 402);
  assert.equal(searchCalls.length, 1);
});

test('test 6: concurrent same proof -> only one 200', async () => {
  const alipay = createFakeAlipay({ onVerify: okVerify() });
  const { app } = buildApp({ alipay });
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = buildProof();

  const [r1, r2] = await Promise.all([
    app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' }),
    app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 402]);
});

test('test 7: proof from query A cannot be used for query B', async () => {
  const alipay = createFakeAlipay({ onVerify: okVerify() });
  const { app } = buildApp({ alipay });
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '查询A' }, headers: {}, ip: '1.1.1.1' });
  const proofForA = buildProof();

  const resB = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '查询B' }, headers: { 'Payment-Proof': proofForA }, ip: '1.1.1.1' });
  assert.equal(resB.status, 402);
});

test('test 9: expired order -> 402 even with otherwise-valid proof', async () => {
  const alipay = createFakeAlipay({ onVerify: okVerify() });
  const { app, setNow } = buildApp({ alipay, now: 1_000_000 });
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = buildProof();

  setNow(1_000_000 + 20 * 60 * 1000); // 20 分钟后，超过 15 分钟 TTL
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(res.status, 402);
});
