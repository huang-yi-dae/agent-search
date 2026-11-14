import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.join(__dirname, '..', 'server', 'index.mjs');

function runWithEnv(env, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [indexPath], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { child.kill(); }, timeoutMs);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

test('test 14 (process-level): missing env vars -> process exits non-zero, stdout/stderr never contain secret values', async () => {
  const secretValue = 'THIS-MUST-NEVER-APPEAR-IN-OUTPUT';
  const { code, stdout, stderr } = await runWithEnv({
    ALIPAY_APP_ID: secretValue,
    // 其余全部缺失
    PATH: process.env.PATH,
  });
  assert.notEqual(code, 0);
  assert.ok(!stdout.includes(secretValue));
  assert.ok(!stderr.includes(secretValue));
  assert.ok(stdout.includes('ALIPAY_APP_ID: CONFIGURED'));
  assert.ok(stdout.includes('ALIPAY_SERVICE_ID: MISSING'));
});

test('server smoke test: full env -> /healthz and /v1/pricing respond without payment', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'as-server-'));
  const dbPath = path.join(dir, 'orders.sqlite');
  const port = 18765;

  const child = spawn(process.execPath, [indexPath], {
    env: {
      ...process.env,
      ALIPAY_APP_ID: 'app', ALIPAY_APP_PRIVATE_KEY: 'key', ALIPAY_PUBLIC_KEY: 'pub',
      ALIPAY_GATEWAY: 'http://127.0.0.1:1', ALIPAY_SERVICE_ID: 'svc', // 端口 1 本机必然连接被拒，不发出任何外部网络请求
      BOCHA_API_KEY: 'bocha-key',
      PRICE_GENERAL: '0.05', PRICE_CN_TECH: '0.10', PRICE_EN_TECH: '0.10',
      PORT: String(port), DB_PATH: dbPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server did not start in time')), 5000);
      child.stdout.on('data', (d) => {
        if (d.toString().includes('listening')) { clearTimeout(timer); resolve(); }
      });
      child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited early with code ${code}`)); });
    });

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200);

    const pricing = await fetch(`http://127.0.0.1:${port}/v1/pricing`);
    assert.equal(pricing.status, 200);
    const pricingBody = await pricing.json();
    assert.equal(pricingBody.general, '0.05');

    // precreate 会真的尝试连 ALIPAY_GATEWAY（这里指向本机端口 1，必然连接被拒），
    // client.mjs 把这类失败映射成 GATEWAY_UNAVAILABLE -> app.mjs 返回 503，而不是 402。
    const search = await fetch(`http://127.0.0.1:${port}/v1/search?q=test`);
    assert.equal(search.status, 503);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((resolve) => child.on('exit', resolve));
    }
    // Windows 下子进程刚退出时 SQLite WAL 文件句柄可能还没完全释放，重试几次再删。
    for (let i = 0; i < 10; i++) {
      try { rmSync(dir, { recursive: true, force: true }); break; }
      catch { await new Promise((r) => setTimeout(r, 100)); }
    }
  }
});
