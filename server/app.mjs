/**
 * app.mjs — 402 状态机。只依赖注入的 { search, alipay, orders, pricing, clock, ratelimit }。
 * 不直接 import 真实支付宝 / 真实博查 / node:sqlite，便于单元测试。
 */

import { createHash, randomBytes } from 'node:crypto';

const VALID_DOMAINS = new Set(['general', 'cn_tech', 'en_tech']);
const DEFAULT_LIMIT = 6;
const MAX_LIMIT = 10;
const MAX_Q_LEN = 200;
const ORDER_TTL_MS = 15 * 60 * 1000;

function jsonResponse(status, bodyObj, headers = {}) {
  return { status, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(bodyObj) };
}

function hasControlChars(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

function validateQuery(query) {
  const q = query.q;
  if (typeof q !== 'string' || q.length === 0 || q.length > MAX_Q_LEN || hasControlChars(q)) {
    return { error: 'q 缺失、超长或含控制字符' };
  }
  const domain = query.domain === undefined ? 'general' : query.domain;
  if (!VALID_DOMAINS.has(domain)) {
    return { error: '非法 domain' };
  }
  let limit = query.limit === undefined ? DEFAULT_LIMIT : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return { error: 'limit 必须是 1..10 的整数' };
  }
  return { q, domain, limit };
}

function normalizedFingerprint(method, path, { domain, limit, q }) {
  const canonical = `domain=${domain}&limit=${limit}&q=${q}`;
  return createHash('sha256').update(`${method}\n${path}\n${canonical}`).digest('hex');
}

function genOutTradeNo() {
  return 'AS' + randomBytes(13).toString('hex').slice(0, 30);
}

function decodePaymentProof(headerValue) {
  try {
    const json = Buffer.from(headerValue, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    const paymentProof = parsed?.protocol?.payment_proof;
    const tradeNo = parsed?.protocol?.trade_no;
    const clientSession = parsed?.method?.client_session;
    if (!paymentProof || !tradeNo || !clientSession) return null;
    return { paymentProof, tradeNo, clientSession };
  } catch {
    return null;
  }
}

export function createApp({ search, alipay, orders, pricing, clock, ratelimit, serviceId }) {
  async function handleRequest(req) {
    const { method, path, query, headers, ip } = req;

    const validated = validateQuery(query);
    if (validated.error) {
      return jsonResponse(400, { error: validated.error });
    }
    const { q, domain, limit } = validated;

    if (!ratelimit.check(ip)) {
      return jsonResponse(429, { error: '限流：请求过于频繁' });
    }

    const fingerprint = normalizedFingerprint(method, path, { domain, limit, q });
    const proofHeader = headers['Payment-Proof'] || headers['payment-proof'];

    if (!proofHeader) {
      return handleNoProof({ fingerprint, domain });
    }
    return handleWithProof({ proofHeader, fingerprint, q, domain, limit });
  }

  async function handleNoProof({ fingerprint, domain }) {
    const now = clock.now();
    const existing = orders.findPendingByFingerprint(fingerprint, now);
    const amount = pricing.getPrice(domain);

    let order;
    if (existing) {
      order = existing;
    } else {
      const outTradeNo = genOutTradeNo();
      let precreateResult;
      try {
        precreateResult = await alipay.precreate({
          outTradeNo,
          serviceId,
          goodsName: `agent-search:${domain}`,
          amount,
          payBefore: now + ORDER_TTL_MS,
          currency: 'CNY',
        });
      } catch (e) {
        if (e && e.code === 'GATEWAY_UNAVAILABLE') {
          return jsonResponse(503, { error: '支付网关不可用' });
        }
        throw e;
      }
      order = orders.create({
        outTradeNo,
        fingerprint,
        amount,
        amtPrePayId: precreateResult.amtPrePayId,
        expiresAt: now + ORDER_TTL_MS,
        createdAt: now,
      });
    }

    return jsonResponse(402, {
      amount: order.amount,
      currency: 'CNY',
      goods_name: `agent-search:${domain}`,
      out_trade_no: order.outTradeNo,
      expires_at: order.expiresAt,
    }, {
      amtPaymentLink: order.amtPrePayId,
      'Payment-Needed': order.amtPrePayId,
    });
  }

  async function handleWithProof({ proofHeader, fingerprint, q, domain, limit }) {
    const decoded = decodePaymentProof(proofHeader);
    if (!decoded) {
      return jsonResponse(402, { error: '凭证格式错误' });
    }

    const now = clock.now();
    // 本地订单按指纹查找：买方协议要求原样重放同一请求，指纹与首次 402 时一致。
    // decoded.tradeNo 是支付宝交易号，只用于传给 verify 及之后的一致性核对，不是查找键。
    const localOrder = orders.findByFingerprint(fingerprint);
    if (!localOrder) {
      return jsonResponse(402, { error: '订单不存在' });
    }
    if (localOrder.status !== 'PENDING') {
      return jsonResponse(402, { error: '订单状态不允许' });
    }
    if (localOrder.expiresAt <= now) {
      return jsonResponse(402, { error: '订单已过期' });
    }
    if (localOrder.fingerprint !== fingerprint) {
      return jsonResponse(402, { error: '凭证与请求不匹配' });
    }

    let verifyResult;
    try {
      verifyResult = await alipay.verify({
        tradeNo: decoded.tradeNo,
        paymentProof: decoded.paymentProof,
        clientSession: decoded.clientSession,
        outTradeNo: localOrder.outTradeNo,
      });
    } catch (e) {
      if (e && e.code === 'GATEWAY_UNAVAILABLE') {
        return jsonResponse(503, { error: '支付网关不可用' });
      }
      throw e;
    }

    if (!verifyResult.active) {
      return jsonResponse(402, { error: '支付未生效' });
    }
    if (verifyResult.amount !== localOrder.amount) {
      return jsonResponse(402, { error: '金额不符' });
    }
    if (verifyResult.outTradeNo !== localOrder.outTradeNo) {
      return jsonResponse(402, { error: '订单号不符' });
    }

    orders.attachTradeNo(localOrder.outTradeNo, verifyResult.tradeNo);

    const claimed = orders.claimForFulfilling(localOrder.outTradeNo, clock.now());
    if (!claimed) {
      return jsonResponse(402, { error: '订单已被使用或已过期' });
    }

    let searchResult;
    try {
      searchResult = await search(q, { domain, limit });
    } catch {
      orders.markRefundDue(localOrder.outTradeNo);
      return jsonResponse(502, { error: '检索失败', trade_no: verifyResult.tradeNo });
    }

    if (!searchResult || !searchResult.results || searchResult.results.length === 0) {
      orders.markRefundDue(localOrder.outTradeNo);
      return jsonResponse(502, { error: '检索无结果', trade_no: verifyResult.tradeNo });
    }

    orders.markFulfilled(localOrder.outTradeNo);

    return jsonResponse(200, {
      query: q,
      route: searchResult.route,
      results: searchResult.results,
      billing: { amount: localOrder.amount, currency: 'CNY', trade_no: verifyResult.tradeNo },
    });
  }

  return { handleRequest };
}
