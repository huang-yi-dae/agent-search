import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { createOrders } from '../server/orders.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('orders.mjs: claimForFulfilling is atomic across real OS threads (20 concurrent claimers, 1 winner)', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'as-orders-'));
  const dbPath = path.join(dir, 'orders.sqlite');
  const orders = createOrders(dbPath);
  orders.create({ outTradeNo: 'RACE1', fingerprint: 'fp-race', amount: '0.05', amtPrePayId: 'PRE1', expiresAt: Date.now() + 60000, createdAt: Date.now() });
  orders.close();

  const workerPath = path.join(__dirname, '..', 'test-helpers', 'claim-worker.mjs');
  const N = 20;
  const results = await Promise.all(Array.from({ length: N }, () => new Promise((resolve, reject) => {
    const w = new Worker(workerPath, { workerData: { dbPath, outTradeNo: 'RACE1', nowMs: Date.now() + 1000 } });
    w.on('message', resolve);
    w.on('error', reject);
  })));

  const wins = results.filter(r => r === true).length;
  assert.equal(wins, 1, `expected exactly 1 winner, got ${wins} out of ${N}`);

  rmSync(dir, { recursive: true, force: true });
});
