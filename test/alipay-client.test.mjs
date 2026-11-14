import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAlipayClient } from '../server/alipay/client.mjs';

// 这些测试只验证 client.mjs 的参数拼装与错误映射逻辑，不发出任何真实网络请求。
// 真正打通支付宝沙箱（method 名是否存在、字段命名是否正确）属于手动联调，不在自动化测试范围内，
// 原因见设计文档 §13：npm 包里搜不到专用方法，exec 通用调用是否真的支持这两个 method 未经验证。

test('createAlipayClient throws synchronously when appId/privateKey are empty (SDK construction validates eagerly)', () => {
  assert.throws(() => {
    createAlipayClient({ appId: '', privateKey: '', alipayPublicKey: '', gateway: 'https://example.invalid' });
  });
});

test('createAlipayClient.precreate rejects with GATEWAY_UNAVAILABLE when the SDK cannot produce a request (bad key material, no network reached)', async () => {
  // 私钥格式不对会让 sdk.exec 在签名阶段本地失败，不发出任何网络请求——
  // 这里验证的是 client.mjs 把"拿不到可用响应"统一映射为 503，而不是验证真连上了网关。
  const client = createAlipayClient({
    appId: 'test-app-id',
    privateKey: '-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAK...\n-----END RSA PRIVATE KEY-----',
    alipayPublicKey: '-----BEGIN PUBLIC KEY-----\nMFwwDQYJKoZIhvcNAQEBBQADSwAw...\n-----END PUBLIC KEY-----',
    gateway: 'https://sandbox.invalid.example/gateway.do',
  });

  await assert.rejects(
    () => client.precreate({ outTradeNo: 'O1', serviceId: 'S1', goodsName: 'g', amount: '0.05', payBefore: Date.now() + 1000, currency: 'CNY' }),
    (err) => {
      assert.equal(err.code, 'GATEWAY_UNAVAILABLE');
      return true;
    }
  );
});
