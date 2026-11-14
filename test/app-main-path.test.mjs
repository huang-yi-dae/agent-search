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
  return { app, alipay, orders, pricing, clock, ratelimit, searchFn, setNow: (v) => { now = v; } };
}

test('test 1: no Payment-Proof header -> 402, precreate called once, headers+body correct', async () => {
  const { app, alipay } = buildApp();
  const res = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.2.3.4' });

  assert.equal(res.status, 402);
  assert.equal(alipay.precreateCallCount, 1);
  assert.equal(res.headers['amtPaymentLink'] !== undefined || res.headers['Payment-Needed'] !== undefined, true);
  const body = JSON.parse(res.body);
  assert.equal(body.amount, '0.05');
  assert.ok(body.out_trade_no);
  assert.ok(body.expires_at);
});

test('test 3: valid Payment-Proof -> 200, order becomes FULFILLED', async () => {
  const alipay = createFakeAlipay({
    onVerify: (params) => ({
      active: true,
      amount: '0.05',
      outTradeNo: params.outTradeNo,
      tradeNo: params.tradeNo,
      resourceId: 'R1',
    }),
  });
  const { app, orders } = buildApp({ alipay });

  const first = await app.handleRequest({ method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: {}, ip: '1.2.3.4' });
  const body402 = JSON.parse(first.body);
  const outTradeNo = body402.out_trade_no;

  const proof = Buffer.from(JSON.stringify({
    protocol: { payment_proof: 'proof-xyz', trade_no: 'TRADE_1' },
    method: { client_session: 'session-abc' },
  })).toString('base64');

  const second = await app.handleRequest({
    method: 'GET', path: '/v1/search', query: { q: '测试' }, headers: { 'Payment-Proof': proof }, ip: '1.2.3.4',
  });

  assert.equal(second.status, 200);
  const body = JSON.parse(second.body);
  assert.equal(body.query, '测试');
  assert.equal(body.billing.amount, '0.05');
  assert.equal(body.billing.trade_no, 'TRADE_1');

  const order = orders.findByOutTradeNo(outTradeNo);
  assert.equal(order.status, 'FULFILLED');
});
