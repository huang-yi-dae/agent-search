/**
 * orders-memory.mjs — 订单表的内存实现，满足与 orders.mjs（SQLite）相同的接口。
 * 用于 app.mjs 单元测试，不代表最终持久化方案。
 */

export function createMemoryOrders() {
  const byOutTradeNo = new Map();

  return {
    findPendingByFingerprint(fingerprint, nowMs) {
      for (const order of byOutTradeNo.values()) {
        if (order.fingerprint === fingerprint && order.status === 'PENDING' && order.expiresAt > nowMs) {
          return { ...order };
        }
      }
      return null;
    },

    findByFingerprint(fingerprint) {
      // 不限状态/是否过期，用于凭证重放路径：app.mjs 自己判断状态与过期。
      // 同一指纹可能有多笔历史订单（旧订单已 FULFILLED/EXPIRED 后又生成新订单），取 createdAt 最大的一笔。
      let best = null;
      for (const order of byOutTradeNo.values()) {
        if (order.fingerprint === fingerprint && (!best || order.createdAt > best.createdAt)) best = order;
      }
      return best ? { ...best } : null;
    },

    create({ outTradeNo, fingerprint, amount, amtPrePayId, expiresAt, createdAt }) {
      const order = { outTradeNo, fingerprint, amount, amtPrePayId, tradeNo: null, status: 'PENDING', expiresAt, createdAt };
      byOutTradeNo.set(outTradeNo, order);
      return { ...order };
    },

    findByOutTradeNo(outTradeNo) {
      const order = byOutTradeNo.get(outTradeNo);
      return order ? { ...order } : null;
    },

    attachTradeNo(outTradeNo, tradeNo) {
      const order = byOutTradeNo.get(outTradeNo);
      if (order) order.tradeNo = tradeNo;
    },

    claimForFulfilling(outTradeNo, nowMs) {
      const order = byOutTradeNo.get(outTradeNo);
      if (!order) return false;
      if (order.status !== 'PENDING') return false;
      if (order.expiresAt <= nowMs) return false;
      order.status = 'FULFILLING';
      return true;
    },

    markFulfilled(outTradeNo) {
      const order = byOutTradeNo.get(outTradeNo);
      if (order) order.status = 'FULFILLED';
    },

    markRefundDue(outTradeNo) {
      const order = byOutTradeNo.get(outTradeNo);
      if (order) order.status = 'REFUND_DUE';
    },
  };
}
