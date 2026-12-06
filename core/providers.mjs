/**
 * providers.mjs — 真实检索 provider 实现，从原 search-router.mjs 原样搬出。
 * 每个函数签名为 (query, limit) -> Promise<Array<{source,title,url,snippet}>>。
 */

import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CORE_DIR = path.dirname(fileURLToPath(import.meta.url));
const TOOL_DIR = path.join(CORE_DIR, '..'); // 项目根目录，与原 search-router.mjs 的 TOOL_DIR 一致
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const PROFILE_DIR = path.join(TOOL_DIR, '.chrome-profile');

async function fetchText(url, opts = {}, timeoutMs = 15000) {
  const resp = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  return resp.text();
}

async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  return JSON.parse(await fetchText(url, opts, timeoutMs));
}

function clean(s) { return (s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); }
function pick(text, re) { const m = text.match(re); return m ? clean(m[1]) : ''; }

export async function searchArxiv(query, limit) {
  const xml = await fetchText(`https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`all:"${query}"`)}&max_results=${limit}`);
  return xml.split('<entry>').slice(1).map(e => ({
    source: 'arxiv',
    title: pick(e, /<title>([\s\S]*?)<\/title>/),
    url: pick(e, /<id>([\s\S]*?)<\/id>/),
    snippet: pick(e, /<summary>([\s\S]*?)<\/summary>/).slice(0, 300),
  })).filter(x => x.title);
}

export async function searchGithub(query, limit) {
  const j = await fetchJson(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${limit}`, {
    headers: { 'Accept': 'application/vnd.github+json' },
  });
  return (j.items || []).map(r => ({
    source: 'github',
    title: r.full_name,
    url: r.html_url,
    snippet: clean(r.description).slice(0, 300),
  }));
}

export async function searchHn(query, limit) {
  const j = await fetchJson(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=${limit}`);
  return (j.hits || []).filter(h => h.title || h.story_title).map(h => ({
    source: 'hn',
    title: h.title || h.story_title,
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    snippet: clean(h.comment_text || h.story_text).slice(0, 300),
  }));
}

export async function searchJuejin(query, limit) {
  const payload = { key_word: query, id_type: 0, cursor: '0', limit, search_type: 0 };
  const j = await fetchJson('https://api.juejin.cn/search_api/v1/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const out = [];
  for (const item of j.data || []) {
    const info = (item.result_model || {}).article_info || {};
    if (info.article_id) out.push({
      source: 'juejin',
      title: clean(info.title),
      url: `https://juejin.cn/post/${info.article_id}`,
      snippet: clean(info.brief_content).slice(0, 300),
    });
  }
  return out;
}

export async function searchCsdn(query, limit) {
  const j = await fetchJson(`https://so.csdn.net/api/v3/search?q=${encodeURIComponent(query)}&t=blog&p=1&s=0&tm=0&lv=-1&ft=0&l=&u=`);
  return (j.result_vos || []).slice(0, limit).map(item => ({
    source: 'csdn',
    title: clean(item.title),
    url: (item.url || '').split('?')[0],
    snippet: clean(item.digest).slice(0, 300),
  }));
}

async function loadBochaKeyWithFileFallback() {
  if (process.env.BOCHA_API_KEY) return process.env.BOCHA_API_KEY.trim();
  try { return (await readFile(path.join(TOOL_DIR, '.bocha-key'), 'utf8')).trim(); } catch { return ''; }
}

async function searchBochaWithKey(key, query, limit, freshness) {
  if (!key) throw new Error('BOCHA_NO_KEY');
  const j = await fetchJson('https://api.bochaai.com/v1/web-search', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, freshness, summary: true, count: Math.min(limit, 50) }),
  });
  return (((j.data || {}).webPages || {}).value || []).map(p => ({
    source: 'bocha',
    title: p.name,
    url: p.url,
    snippet: (p.summary || p.snippet || '').slice(0, 300),
  }));
}

/**
 * searchBocha — CLI 用，沿用原行为：优先环境变量，其次读取同目录 .bocha-key 文件。
 * 云端代码路径（server/index.mjs）禁止调用此函数，必须用 searchBochaEnvOnly。
 */
export async function searchBocha(query, limit, freshness = 'noLimit') {
  const key = await loadBochaKeyWithFileFallback();
  return searchBochaWithKey(key, query, limit, freshness);
}

/**
 * searchBochaEnvOnly — 云端用，只认 BOCHA_API_KEY 环境变量，函数体内没有任何文件读取调用，
 * 结构上不可能触达 .bocha-key。
 */
export async function searchBochaEnvOnly(query, limit, freshness = 'noLimit') {
  const key = (process.env.BOCHA_API_KEY || '').trim();
  return searchBochaWithKey(key, query, limit, freshness);
}

async function resolvePlaywright() {
  // 优先 PLAYWRIGHT_CORE_PATH 显式指定；否则按候选目录顺序回退（保留本机默认行为，同时兼容标准 npm 缓存目录）。
  const explicit = process.env.PLAYWRIGHT_CORE_PATH;
  if (explicit && existsSync(explicit)) {
    const mod = await import('file:///' + explicit.replace(/\\/g, '/'));
    return mod.default && mod.default.chromium ? mod.default : mod;
  }
  const npxDirs = [
    process.env.NPM_CACHE_NPX_DIR,
    'D:\\npm-cache\\_npx',
    path.join(process.env.USERPROFILE || process.env.HOME || '', '.npm', '_npx'),
  ].filter(Boolean);
  for (const npxDir of npxDirs) {
    if (!existsSync(npxDir)) continue;
    for (const d of await readdir(npxDir)) {
      const p = path.join(npxDir, d, 'node_modules', 'playwright-core', 'index.js');
      if (existsSync(p)) {
        const mod = await import('file:///' + p.replace(/\\/g, '/'));
        return mod.default && mod.default.chromium ? mod.default : mod;
      }
    }
  }
  throw new Error('playwright-core 未找到：设 PLAYWRIGHT_CORE_PATH 指向 index.js，或设 NPM_CACHE_NPX_DIR 指定 npx 缓存目录');
}

export async function browserSearch(query, limit, engine = 'auto') {
  const pw = await resolvePlaywright();
  const chromium = pw.chromium;
  mkdirSync(PROFILE_DIR, { recursive: true });
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chrome',
    headless: true,
    viewport: { width: 1366, height: 864 },
    userAgent: UA,
    args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
  });
  try {
    const page = context.pages()[0] || await context.newPage();

    async function run360() {
      await page.goto(`https://www.so.com/s?q=${encodeURIComponent(query)}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      if ((await page.title()).includes('验证码')) throw new Error('360_CAPTCHA');
      await page.waitForTimeout(800);
      const items = await page.evaluate(() => Array.from(document.querySelectorAll('h3 a[data-mdurl]')).slice(0, 50).map(a => ({
        source: '360_so',
        title: a.innerText.trim(),
        url: a.getAttribute('data-mdurl'),
        snippet: (a.closest('li')?.querySelector('.res-desc, .res-rich, p')?.innerText || '').trim().slice(0, 300),
      })));
      if (!items.length) throw new Error('360_EMPTY');
      return items;
    }

    async function runToutiao() {
      await page.goto(`https://so.toutiao.com/search?dvpf=pc&source=input&keyword=${encodeURIComponent(query)}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(2000);
      if ((await page.content()).includes('验证码')) throw new Error('TOUTIAO_CAPTCHA');
      await page.waitForSelector('a[href*="/search/jump?url="]', { timeout: 8000 }).catch(() => {});
      const items = await page.evaluate(() => {
        function unwrap(u) {
          try {
            if (u.includes('/search/jump?url=')) {
              const m = u.match(/[?&]url=([^&]+)/);
              if (m) {
                let real = decodeURIComponent(m[1]);
                const m2 = real.match(/[?&]url=([^&]+)/);
                if (m2) real = decodeURIComponent(m2[1]);
                return real;
              }
            }
          } catch (e) { /* 保持原样 */ }
          return u;
        }
        const out = [];
        document.querySelectorAll('a[href*="/search/jump?url="]').forEach(a => {
          const cls = a.className || '';
          if (cls.includes('align-middle') || cls.includes('text-underline')) return;
          const t = a.innerText.trim();
          if (t.length > 6) {
            out.push({ source: 'toutiao', title: t, url: unwrap(a.href), snippet: (a.closest('div.cs-view')?.innerText || '').replace(t, '').trim().slice(0, 300) });
          }
        });
        return out.slice(0, 50);
      });
      if (!items.length) throw new Error('TOUTIAO_EMPTY');
      return items;
    }

    let items;
    if (engine === '360') items = await run360();
    else if (engine === 'toutiao') items = await runToutiao();
    else {
      try { items = await run360(); }
      catch (e) { process.stderr.write(`[router] 360 失败(${e.message})，热备头条\n`); items = await runToutiao(); }
    }
    return items.slice(0, limit);
  } finally {
    await context.close();
  }
}
