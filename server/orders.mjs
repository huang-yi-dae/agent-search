/**
 * orders.mjs — 订单表，node:sqlite 实现。接口与 orders-memory.mjs 一致。
 */

import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  out_trade_no TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  amount TEXT NOT NULL,
  amt_pre_pay_id TEXT,
  trade_no TEXT UNIQUE,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_fingerprint ON orders(fingerprint);
`;

function rowToOrder(row) {
  if (!row) return null;
  return {
    outTradeNo: row.out_trade_no,
    fingerprint: row.fingerprint,
    amount: row.amount,
    amtPrePayId: row.amt_pre_pay_id,
    tradeNo: row.trade_no,
    status: row.status,
    expiresAt: Number(row.expires_at),
    createdAt: Number(row.created_at),
  };
}

export function createOrders(dbPath) {
  const db = new DatabaseSync(dbPath);
  // 多进程/多连接并发写：WAL 允许读写并行，busy_timeout 让写锁冲突等待而不是立刻抛 SQLITE_BUSY。
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(SCHEMA);

  const stFindPendingByFingerprint = db.prepare(
    `SELECT * FROM orders WHERE fingerprint = ? AND status = 'PENDING' AND expires_at > ? ORDER BY created_at DESC LIMIT 1`
  );
  const stFindByFingerprint = db.prepare(
    `SELECT * FROM orders WHERE fingerprint = ? ORDER BY created_at DESC LIMIT 1`
  );
  const stFindByOutTradeNo = db.prepare(`SELECT * FROM orders WHERE out_trade_no = ?`);
  const stInsert = db.prepare(
    `INSERT INTO orders (out_trade_no, fingerprint, amount, amt_pre_pay_id, trade_no, status, expires_at, created_at)
     VALUES (?, ?, ?, ?, NULL, 'PENDING', ?, ?)`
  );
  const stAttachTradeNo = db.prepare(`UPDATE orders SET trade_no = ? WHERE out_trade_no = ?`);
  const stClaim = db.prepare(
    `UPDATE orders SET status = 'FULFILLING' WHERE out_trade_no = ? AND status = 'PENDING' AND expires_at > ?`
  );
  const stMarkFulfilled = db.prepare(`UPDATE orders SET status = 'FULFILLED' WHERE out_trade_no = ?`);
  const stMarkRefundDue = db.prepare(`UPDATE orders SET status = 'REFUND_DUE' WHERE out_trade_no = ?`);

  return {
    findPendingByFingerprint(fingerprint, nowMs) {
      return rowToOrder(stFindPendingByFingerprint.get(fingerprint, nowMs));
    },
    findByFingerprint(fingerprint) {
      return rowToOrder(stFindByFingerprint.get(fingerprint));
    },
    create({ outTradeNo, fingerprint, amount, amtPrePayId, expiresAt, createdAt }) {
      stInsert.run(outTradeNo, fingerprint, amount, amtPrePayId, expiresAt, createdAt);
      return rowToOrder(stFindByOutTradeNo.get(outTradeNo));
    },
    findByOutTradeNo(outTradeNo) {
      return rowToOrder(stFindByOutTradeNo.get(outTradeNo));
    },
    attachTradeNo(outTradeNo, tradeNo) {
      stAttachTradeNo.run(tradeNo, outTradeNo);
    },
    claimForFulfilling(outTradeNo, nowMs) {
      const result = stClaim.run(outTradeNo, nowMs);
      return result.changes === 1;
    },
    markFulfilled(outTradeNo) {
      stMarkFulfilled.run(outTradeNo);
    },
    markRefundDue(outTradeNo) {
      stMarkRefundDue.run(outTradeNo);
    },
    close() {
      db.close();
    },
  };
}
