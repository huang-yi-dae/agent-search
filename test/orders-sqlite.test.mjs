import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOrders } from '../server/orders.mjs';

function makeOrders() {
  return createOrders(':memory:');
}

test('orders.mjs: create + findByOutTradeNo roundtrip', () => {
  const orders = makeOrders();
  orders.create({ outTradeNo: 'O1', fingerprint: 'fp1', amount: '0.05', amtPrePayId: 'PRE1', expiresAt: 2000, createdAt: 1000 });
  const found = orders.findByOutTradeNo('O1');
  assert.equal(found.status, 'PENDING');
  assert.equal(found.amount, '0.05');
  orders.close();
});

test('orders.mjs: findPendingByFingerprint respects expiry and status', () => {
  const orders = makeOrders();
  orders.create({ outTradeNo: 'O1', fingerprint: 'fp1', amount: '0.05', amtPrePayId: 'PRE1', expiresAt: 2000, createdAt: 1000 });
  assert.ok(orders.findPendingByFingerprint('fp1', 1500));
  assert.equal(orders.findPendingByFingerprint('fp1', 2500), null); // 过期
  orders.markFulfilled('O1');
  assert.equal(orders.findPendingByFingerprint('fp1', 1500), null); // 非 PENDING
  orders.close();
});

test('orders.mjs: claimForFulfilling only succeeds once (sequential)', () => {
  const orders = makeOrders();
  orders.create({ outTradeNo: 'O1', fingerprint: 'fp1', amount: '0.05', amtPrePayId: 'PRE1', expiresAt: 2000, createdAt: 1000 });
  const first = orders.claimForFulfilling('O1', 1500);
  const second = orders.claimForFulfilling('O1', 1500);
  assert.equal(first, true);
  assert.equal(second, false);
  orders.close();
});

test('orders.mjs: claimForFulfilling fails on expired order', () => {
  const orders = makeOrders();
  orders.create({ outTradeNo: 'O1', fingerprint: 'fp1', amount: '0.05', amtPrePayId: 'PRE1', expiresAt: 2000, createdAt: 1000 });
  const claimed = orders.claimForFulfilling('O1', 2500);
  assert.equal(claimed, false);
  orders.close();
});

test('orders.mjs: findByFingerprint returns most recent regardless of status', () => {
  const orders = makeOrders();
  orders.create({ outTradeNo: 'O1', fingerprint: 'fp1', amount: '0.05', amtPrePayId: 'PRE1', expiresAt: 2000, createdAt: 1000 });
  orders.markFulfilled('O1');
  orders.create({ outTradeNo: 'O2', fingerprint: 'fp1', amount: '0.05', amtPrePayId: 'PRE2', expiresAt: 3000, createdAt: 2000 });
  const found = orders.findByFingerprint('fp1');
  assert.equal(found.outTradeNo, 'O2');
  orders.close();
});
