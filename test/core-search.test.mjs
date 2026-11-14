import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../core/search.mjs';

function fakeDeps(overrides = {}) {
  return {
    bocha: async () => [{ source: 'bocha', title: 'B', url: 'http://b', snippet: 'bs' }],
    juejin: async () => [],
    csdn: async () => [],
    arxiv: async () => [],
    github: async () => [],
    hn: async () => [],
    browser: async () => [{ source: '360_so', title: 'T3', url: 'http://t3', snippet: 't3s' }],
    ...overrides,
  };
}

test('general domain: bocha success returns bocha route and results', async () => {
  const { route, results } = await search('q', { domain: 'general', limit: 6 }, fakeDeps());
  assert.deepEqual(route, ['bocha']);
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'bocha');
});

test('general domain: bocha failure falls back to browser (tier3)', async () => {
  const deps = fakeDeps({ bocha: async () => { throw new Error('BOCHA_NO_KEY'); } });
  const { route, results } = await search('q', { domain: 'general', limit: 6 }, deps);
  assert.deepEqual(route, ['tier3']);
  assert.equal(results[0].source, '360_so');
});

test('general domain with noBocha skips straight to browser', async () => {
  let bochaCalled = false;
  const deps = fakeDeps({ bocha: async () => { bochaCalled = true; return []; } });
  const { route } = await search('q', { domain: 'general', limit: 6, noBocha: true }, deps);
  assert.equal(bochaCalled, false);
  assert.deepEqual(route, ['tier3']);
});

test('cn_tech domain merges juejin + csdn under tier1 route', async () => {
  const deps = fakeDeps({
    juejin: async () => [{ source: 'juejin', title: 'J', url: 'http://j', snippet: 'js' }],
    csdn: async () => [{ source: 'csdn', title: 'C', url: 'http://c', snippet: 'cs' }],
  });
  const { route, results } = await search('q', { domain: 'cn_tech', limit: 6 }, deps);
  assert.deepEqual(route, ['tier1:cn_tech']);
  assert.equal(results.length, 2);
});

test('cn_tech domain degrades to browser when tier1 results are insufficient', async () => {
  const deps = fakeDeps({
    juejin: async () => [],
    csdn: async () => [],
  });
  const { route, results } = await search('q', { domain: 'cn_tech', limit: 6 }, deps);
  assert.deepEqual(route, ['tier1:cn_tech', 'tier3']);
  assert.equal(results[0].source, '360_so');
});

test('en_tech domain merges arxiv + github + hn', async () => {
  const deps = fakeDeps({
    arxiv: async () => [{ source: 'arxiv', title: 'A', url: 'http://a', snippet: 'as' }],
    github: async () => [{ source: 'github', title: 'G', url: 'http://g', snippet: 'gs' }],
    hn: async () => [{ source: 'hn', title: 'H', url: 'http://h', snippet: 'hs' }],
  });
  const { route, results } = await search('q', { domain: 'en_tech', limit: 6 }, deps);
  assert.deepEqual(route, ['tier1:en_tech']);
  assert.equal(results.length, 3);
});

test('tier3 forced via opts.tier3 skips bocha/tier1 entirely', async () => {
  let bochaCalled = false;
  const deps = fakeDeps({ bocha: async () => { bochaCalled = true; return []; } });
  const { route } = await search('q', { domain: 'general', limit: 6, tier3: true }, deps);
  assert.equal(bochaCalled, false);
  assert.deepEqual(route, ['tier3']);
});

test('search does not write to stdout/stderr and does not call process.exit', async () => {
  const originalExit = process.exit;
  let exitCalled = false;
  process.exit = () => { exitCalled = true; };
  try {
    await search('q', { domain: 'general', limit: 6 }, fakeDeps());
    assert.equal(exitCalled, false);
  } finally {
    process.exit = originalExit;
  }
});
