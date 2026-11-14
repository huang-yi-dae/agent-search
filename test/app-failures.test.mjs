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
  const searchFn = overrides.search || (async () => ({ route: ['bocha'], results: [{ source: 'bocha', title: 'T', url: 'http://x', snippet: 'S' }] }));
  const app = createApp({ search: searchFn, alipay, orders, pricing, clock, ratelimit, serviceId: 'SERVICE_1' });
  return { app, alipay, orders, pricing, clock, ratelimit, setNow: (v) => { now = v; } };
}

function get402OutTradeNo(res) { return JSON.parse(res.body).out_trade_no; }

test('test 4: malformed Payment-Proof variants -> 402, never 500', async () => {
  const { app } = buildApp();
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });

  const cases = [
    'not-base64-but-also-not-json!!!',
    Buffer.from('not json at all').toString('base64'),
    Buffer.from(JSON.stringify({ protocol: {}, method: {} })).toString('base64'), // 缺字段
    Buffer.from(JSON.stringify({ protocol: { payment_proof: 'p' }, method: {} })).toString('base64'), // 缺 trade_no / client_session
  ];

  for (const proof of cases) {
    const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
    assert.equal(res.status, 402, `expected 402 for proof=${proof}`);
  }
});

test('test 8a: verify returns active=false -> 402', async () => {
  const alipay = createFakeAlipay({ onVerify: (p) => ({ active: false, amount: '0.05', outTradeNo: p.outTradeNo, tradeNo: p.tradeNo }) });
  const { app } = buildApp({ alipay });
  const first = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = Buffer.from(JSON.stringify({ protocol: { payment_proof: 'p', trade_no: 'T1' }, method: { client_session: 's' } })).toString('base64');
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(res.status, 402);
});

test('test 8b: verify returns mismatched amount -> 402', async () => {
  const alipay = createFakeAlipay({ onVerify: (p) => ({ active: true, amount: '0.01', outTradeNo: p.outTradeNo, tradeNo: p.tradeNo }) });
  const { app } = buildApp({ alipay });
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = Buffer.from(JSON.stringify({ protocol: { payment_proof: 'p', trade_no: 'T1' }, method: { client_session: 's' } })).toString('base64');
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(res.status, 402);
});

test('test 8c: verify returns mismatched out_trade_no -> 402', async () => {
  const alipay = createFakeAlipay({ onVerify: (p) => ({ active: true, amount: '0.05', outTradeNo: 'SOMEONE_ELSE', tradeNo: p.tradeNo }) });
  const { app } = buildApp({ alipay });
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = Buffer.from(JSON.stringify({ protocol: { payment_proof: 'p', trade_no: 'T1' }, method: { client_session: 's' } })).toString('base64');
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(res.status, 402);
});

test('test 10: search fails entirely -> 502 + REFUND_DUE, order unusable afterwards', async () => {
  const alipay = createFakeAlipay({ onVerify: (p) => ({ active: true, amount: '0.05', outTradeNo: p.outTradeNo, tradeNo: p.tradeNo }) });
  const searchFn = async () => { throw new Error('ALL_PROVIDERS_FAILED'); };
  const { app, orders } = buildApp({ alipay, search: searchFn });

  const first = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const outTradeNo = get402OutTradeNo(first);
  const proof = Buffer.from(JSON.stringify({ protocol: { payment_proof: 'p', trade_no: 'T1' }, method: { client_session: 's' } })).toString('base64');

  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(res.status, 502);
  const body = JSON.parse(res.body);
  assert.ok(body.trade_no);
  assert.equal(orders.findByOutTradeNo(outTradeNo).status, 'REFUND_DUE');

  const retry = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(retry.status, 402);
});

test('test 11: invalid params -> 400, precreate not called', async () => {
  const { app, alipay } = buildApp();

  const tooLong = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: 'x'.repeat(201) }, headers: {}, ip: '1.1.1.1' });
  assert.equal(tooLong.status, 400);

  const badDomain = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: 'ok', domain: 'nope' }, headers: {}, ip: '1.1.1.1' });
  assert.equal(badDomain.status, 400);

  const badLimit = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: 'ok', limit: '999' }, headers: {}, ip: '1.1.1.1' });
  assert.equal(badLimit.status, 400);

  const missingQ = await app.handleRequest({ method: 'GET', path: '/v1/search', query: {}, headers: {}, ip: '1.1.1.1' });
  assert.equal(missingQ.status, 400);

  assert.equal(alipay.precreateCallCount, 0);
});

test('test 12: rate limited -> 429, precreate not called', async () => {
  const ratelimit = { check: () => false };
  const { app, alipay } = buildApp({ ratelimit });
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '9.9.9.9' });
  assert.equal(res.status, 429);
  assert.equal(alipay.precreateCallCount, 0);
});

test('test 13: alipay gateway unavailable during precreate -> 503', async () => {
  const alipay = createFakeAlipay({ onPrecreate: () => { const e = new Error('gateway down'); e.code = 'GATEWAY_UNAVAILABLE'; throw e; } });
  const { app } = buildApp({ alipay });
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  assert.equal(res.status, 503);
});

test('test 13b: alipay gateway unavailable during verify -> 503', async () => {
  const alipay = createFakeAlipay({ onVerify: () => { const e = new Error('gateway down'); e.code = 'GATEWAY_UNAVAILABLE'; throw e; } });
  const { app } = buildApp({ alipay });
  await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.1.1.1' });
  const proof = Buffer.from(JSON.stringify({ protocol: { payment_proof: 'p', trade_no: 'T1' }, method: { client_session: 's' } })).toString('base64');
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.1.1.1' });
  assert.equal(res.status, 503);
});
