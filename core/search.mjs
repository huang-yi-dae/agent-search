/**
 * core/search.mjs — 纯函数检索路由，不 exit、不写 stdout/stderr（除浏览器层降级提示，保留原行为用于 CLI 诊断）。
 * search(query, opts, deps) -> { route: string[], results: Array }
 */

import * as realProviders from './providers.mjs';

const defaultDeps = {
  bocha: realProviders.searchBocha,
  juejin: realProviders.searchJuejin,
  csdn: realProviders.searchCsdn,
  arxiv: realProviders.searchArxiv,
  github: realProviders.searchGithub,
  hn: realProviders.searchHn,
  browser: realProviders.browserSearch,
};

export async function search(query, opts = {}, deps = defaultDeps) {
  const domain = opts.domain || 'general';
  const limit = opts.limit ?? 6;
  const tier3 = !!opts.tier3;
  const noBocha = !!opts.noBocha;
  const engine = opts.engine || 'auto';

  let results = [];
  const route = [];

  if (!tier3 && domain !== 'general') {
    const runners = domain === 'cn_tech'
      ? [() => deps.juejin(query, limit), () => deps.csdn(query, limit)]
      : [() => deps.arxiv(query, limit), () => deps.github(query, limit), () => deps.hn(query, limit)];
    for (const run of runners) {
      try { results.push(...await run()); } catch (e) { process.stderr.write(`[router] ${e.message}\n`); }
    }
    route.push(`tier1:${domain}`);
    if (results.length < 2) {
      process.stderr.write('[router] Tier 1 结果不足，降级浏览器\n');
      try { results = await deps.browser(query, limit, engine); route.push('tier3'); }
      catch (e) { process.stderr.write(`[router] 浏览器层失败: ${e.message}\n`); }
    }
  } else if (!tier3 && !noBocha) {
    try {
      results = await deps.bocha(query, limit);
      route.push('bocha');
      if (!results.length) throw new Error('BOCHA_EMPTY');
    } catch (e) {
      process.stderr.write(`[router] 博查不可用(${e.message})，降级浏览器\n`);
      results = [];
      results = await deps.browser(query, limit, engine);
      route.push('tier3');
    }
  } else {
    results = await deps.browser(query, limit, engine);
    route.push('tier3');
  }

  return { route, results };
}
