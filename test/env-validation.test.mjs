import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEnv, REQUIRED_ENV_KEYS } from '../server/env.mjs';

test('test 14: missing required env vars -> startup fails, report contains only CONFIGURED/MISSING, never values', () => {
  const env = {
    ALIPAY_APP_ID: 'real-app-id-should-never-appear',
    // 其余缺失
  };
  const result = validateEnv(env);
  assert.equal(result.ok, false);

  const reportText = JSON.stringify(result.report);
  assert.ok(!reportText.includes('real-app-id-should-never-appear'));

  for (const key of REQUIRED_ENV_KEYS) {
    assert.ok(['CONFIGURED', 'MISSING'].includes(result.report[key]), `${key} should report CONFIGURED/MISSING`);
  }
  assert.equal(result.report.ALIPAY_APP_ID, 'CONFIGURED');
  assert.equal(result.report.ALIPAY_SERVICE_ID, 'MISSING');
});

test('all required env vars present -> ok, report never contains any value', () => {
  const env = {
    ALIPAY_APP_ID: 'secret-app-id',
    ALIPAY_APP_PRIVATE_KEY: 'secret-private-key',
    ALIPAY_PUBLIC_KEY: 'secret-public-key',
    ALIPAY_GATEWAY: 'https://secret-gateway.example/gw.do',
    ALIPAY_SERVICE_ID: 'secret-service-id',
    BOCHA_API_KEY: 'secret-bocha-key',
    PRICE_GENERAL: '0.05',
    PRICE_CN_TECH: '0.10',
    PRICE_EN_TECH: '0.10',
    PORT: '8787',
    DB_PATH: './orders.sqlite',
  };
  const result = validateEnv(env);
  assert.equal(result.ok, true);
  const reportText = JSON.stringify(result.report);
  for (const key of Object.keys(env)) {
    if (key === 'PORT' || key === 'DB_PATH') continue; // 这两个值本身不是密钥，可以出现在配置里，但报告仍只应有状态字
    assert.ok(!reportText.includes(env[key]), `report must not leak value of ${key}`);
  }
  for (const key of REQUIRED_ENV_KEYS) {
    assert.equal(result.report[key], 'CONFIGURED');
  }
});

test('price format validation: malformed price fails validateEnv with no value echoed', () => {
  const env = {
    ALIPAY_APP_ID: 'a', ALIPAY_APP_PRIVATE_KEY: 'b', ALIPAY_PUBLIC_KEY: 'c',
    ALIPAY_GATEWAY: 'd', ALIPAY_SERVICE_ID: 'e', BOCHA_API_KEY: 'f',
    PRICE_GENERAL: '0.5', // 一位小数，格式不对
    PRICE_CN_TECH: '0.10', PRICE_EN_TECH: '0.10',
    PORT: '8787', DB_PATH: './x.sqlite',
  };
  const result = validateEnv(env);
  assert.equal(result.ok, false);
  assert.equal(result.report.PRICE_GENERAL, 'MISSING');
});
