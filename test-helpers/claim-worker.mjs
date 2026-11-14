import { workerData, parentPort } from 'node:worker_threads';
import { createOrders } from '../server/orders.mjs';

// 真实服务里连接在进程启动时建一次（server/index.mjs 常驻），不会跟请求一起开关。
// 这里的并发测试目标是 claimForFulfilling 本身的原子性，不是"N 个进程同时冷启动建表"
// 这个不代表真实架构的场景，所以 open 阶段简单重试以越过 WAL 初始化的瞬时锁。
const { dbPath, outTradeNo, nowMs } = workerData;

async function openWithRetry() {
  let lastErr;
  for (let i = 0; i < 100; i++) {
    try { return createOrders(dbPath); }
    catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 10)); }
  }
  throw lastErr;
}

const orders = await openWithRetry();
const claimed = orders.claimForFulfilling(outTradeNo, nowMs);
orders.close();
parentPort.postMessage(claimed);
