#!/usr/bin/env node
/**
 * server/index.mjs — HTTP 入口。读环境变量、校验、组装依赖、启动 node:http 服务器。
 * 云端不暴露 --tier3 / --engine / --no-bocha，也不读取 .bocha-key（§10）。
 */

import { createServer } from 'node:http';
import { validateEnv, REQUIRED_ENV_KEYS } from './env.mjs';
import { createApp } from './app.mjs';
import { createOrders } from './orders.mjs';
import { createPricing } from './pricing.mjs';
import { createRateLimit } from './ratelimit.mjs';
import { createAlipayClient } from './alipay/client.mjs';
import { search as coreSearch } from '../core/search.mjs';
import * as providers from '../core/providers.mjs';

function printEnvReport(report) {
  for (const key of REQUIRED_ENV_KEYS) {
    process.stdout.write(`${key}: ${report[key]}\n`);
  }
}

// 云端 search 不做浏览器兜底：bocha key 只认环境变量 BOCHA_API_KEY，不读 .bocha-key；
// Tier 1 API（juejin/csdn/arxiv/github/hn）正常可用；browser 层直接不提供，缺省策略触发时直接失败，
// 由 app.mjs 的检索失败分支处理为 502 + REFUND_DUE。
function buildCloudSearch() {
  const noBrowser = async () => { throw new Error('TIER3_NOT_AVAILABLE_IN_CLOUD'); };
  return (query, opts) => coreSearch(query, opts, {
    bocha: providers.searchBochaEnvOnly,
    juejin: providers.searchJuejin,
    csdn: providers.searchCsdn,
    arxiv: providers.searchArxiv,
    github: providers.searchGithub,
    hn: providers.searchHn,
    browser: noBrowser,
  });
}

function getClientIp(req, trustProxyHeader) {
  if (trustProxyHeader) {
    const v = req.headers[trustProxyHeader.toLowerCase()];
    if (v) return v.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

export async function main() {
  const { ok, report } = validateEnv(process.env);
  printEnvReport(report);
  if (!ok) {
    process.stderr.write('启动失败：必需的环境变量缺失或格式不合法（见上方报告）\n');
    process.exitCode = 1;
    return;
  }

  const pricing = createPricing({
    general: process.env.PRICE_GENERAL,
    cnTech: process.env.PRICE_CN_TECH,
    enTech: process.env.PRICE_EN_TECH,
  });
  const orders = createOrders(process.env.DB_PATH);
  const ratelimit = createRateLimit({});
  const alipay = createAlipayClient({
    appId: process.env.ALIPAY_APP_ID,
    privateKey: process.env.ALIPAY_APP_PRIVATE_KEY,
    alipayPublicKey: process.env.ALIPAY_PUBLIC_KEY,
    gateway: process.env.ALIPAY_GATEWAY,
  });
  const clock = { now: () => Date.now() };
  const search = buildCloudSearch();

  const app = createApp({ search, alipay, orders, pricing, clock, ratelimit, serviceId: process.env.ALIPAY_SERVICE_ID });

  const trustProxyHeader = process.env.TRUST_PROXY_HEADER || '';

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (url.pathname === '/v1/pricing') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        general: pricing.getPrice('general'),
        cn_tech: pricing.getPrice('cn_tech'),
        en_tech: pricing.getPrice('en_tech'),
        currency: 'CNY',
        note: '每次成功检索收取一次费用，支付通过 Machine Pay (HTTP 402) 完成',
      }));
      return;
    }

    if (url.pathname === '/v1/search' && req.method === 'GET') {
      const query = Object.fromEntries(url.searchParams.entries());
      const ip = getClientIp(req, trustProxyHeader);
      const result = await app.handleRequest({ method: 'GET', path: '/v1/search', query, headers: req.headers, ip });
      res.writeHead(result.status, result.headers);
      res.end(result.body);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  const port = Number(process.env.PORT);
  server.listen(port, () => {
    process.stdout.write(`agent-search cloud server listening on :${port}\n`);
  });

  return server;
}

const isMain = process.argv[1] && process.argv[1].endsWith('index.mjs');
if (isMain) {
  main().catch((e) => {
    process.stderr.write(`启动错误: ${e.message}\n`);
    process.exitCode = 1;
  });
}
