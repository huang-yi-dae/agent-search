import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { searchBochaEnvOnly } from '../core/providers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('server/index.mjs never calls searchBocha (the file-fallback variant), only searchBochaEnvOnly', () => {
  const src = readFileSync(path.join(__dirname, '..', 'server', 'index.mjs'), 'utf8');
  assert.ok(src.includes('searchBochaEnvOnly'));
  assert.ok(!/providers\.searchBocha\b/.test(src));
});

test('searchBochaEnvOnly throws BOCHA_NO_KEY when env var unset, never reads a file', async () => {
  const original = process.env.BOCHA_API_KEY;
  delete process.env.BOCHA_API_KEY;
  try {
    await assert.rejects(() => searchBochaEnvOnly('q', 5), /BOCHA_NO_KEY/);
  } finally {
    if (original !== undefined) process.env.BOCHA_API_KEY = original;
  }
});
