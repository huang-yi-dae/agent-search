/**
 * env.mjs — 启动时环境变量校验。只报告 CONFIGURED / MISSING，绝不回显取值。
 */

const PRICE_FORMAT = /^\d+\.\d{2}$/;

export const REQUIRED_ENV_KEYS = [
  'ALIPAY_APP_ID',
  'ALIPAY_APP_PRIVATE_KEY',
  'ALIPAY_PUBLIC_KEY',
  'ALIPAY_GATEWAY',
  'ALIPAY_SERVICE_ID',
  'BOCHA_API_KEY',
  'PRICE_GENERAL',
  'PRICE_CN_TECH',
  'PRICE_EN_TECH',
  'PORT',
  'DB_PATH',
];

const PRICE_KEYS = new Set(['PRICE_GENERAL', 'PRICE_CN_TECH', 'PRICE_EN_TECH']);

function isValidPrice(value) {
  if (!PRICE_FORMAT.test(value)) return false;
  const n = Number(value);
  return n > 0 && n <= 50;
}

function isPresent(key, value) {
  if (value === undefined || value === null || value === '') return false;
  if (PRICE_KEYS.has(key)) return isValidPrice(value);
  if (key === 'PORT') return Number.isInteger(Number(value)) && Number(value) > 0;
  return true;
}

export function validateEnv(env) {
  const report = {};
  let ok = true;
  for (const key of REQUIRED_ENV_KEYS) {
    const present = isPresent(key, env[key]);
    report[key] = present ? 'CONFIGURED' : 'MISSING';
    if (!present) ok = false;
  }
  return { ok, report };
}
