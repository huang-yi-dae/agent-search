/**
 * client.mjs — 真实支付宝 Machine Pay 客户端。
 *
 * 用 alipay-sdk 的通用 exec(method, params) 调用
 * alipay.aipay.agent.payment.precreate / alipay.aipay.agent.payment.verify。
 * 该 npm 包的类型定义里搜不到这两个专用方法（见设计文档 §13），exec 是官方留的通用口子。
 * 若实测 exec 对这两个接口不可用，需改为 node:crypto 手写 RSA2 签名直连网关——本文件未实现该后备，
 * 因为没有沙箱环境验证，不编造"应该能跑"的代码（遵守用户指令：不要伪造沙箱结果）。
 *
 * 网关/网络错误统一打上 code: 'GATEWAY_UNAVAILABLE'，供 app.mjs 映射为 503。
 */

import { AlipaySdk } from 'alipay-sdk';

const PRECREATE_METHOD = 'alipay.aipay.agent.payment.precreate';
const VERIFY_METHOD = 'alipay.aipay.agent.payment.verify';

function gatewayError(cause) {
  const e = new Error(`支付宝网关调用失败: ${cause?.message || cause}`);
  e.code = 'GATEWAY_UNAVAILABLE';
  e.cause = cause;
  return e;
}

export function createAlipayClient({ appId, privateKey, alipayPublicKey, gateway }) {
  const sdk = new AlipaySdk({
    appId,
    privateKey,
    alipayPublicKey,
    gateway,
  });

  return {
    async precreate({ outTradeNo, serviceId, goodsName, amount, payBefore, currency }) {
      let result;
      try {
        result = await sdk.exec(PRECREATE_METHOD, {
          bizContent: {
            out_trade_no: outTradeNo,
            service_id: serviceId,
            goods_name: goodsName,
            amount,
            pay_before: payBefore,
            currency,
          },
        });
      } catch (e) {
        throw gatewayError(e);
      }
      const amtPrePayId = result?.amtPrePayId || result?.amt_pre_pay_id;
      if (!amtPrePayId) {
        throw gatewayError(new Error('precreate 响应缺少 amt_pre_pay_id'));
      }
      return { amtPrePayId };
    },

    async verify({ tradeNo, paymentProof, clientSession }) {
      let result;
      try {
        result = await sdk.exec(VERIFY_METHOD, {
          bizContent: {
            trade_no: tradeNo,
            payment_proof: paymentProof,
            client_session: clientSession,
          },
        });
      } catch (e) {
        throw gatewayError(e);
      }
      return {
        active: result?.active === true,
        amount: result?.amount,
        outTradeNo: result?.outTradeNo || result?.out_trade_no,
        tradeNo: result?.tradeNo || result?.trade_no,
        resourceId: result?.resourceId || result?.resource_id,
      };
    },
  };
}
