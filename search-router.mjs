#!/usr/bin/env node
/**
 * search-router.mjs — 零密钥检索路由 CLI 外壳（参数解析与打印，检索逻辑见 core/search.mjs）
 *
 * 用法:
 *   node search-router.mjs "查询词"                          # general：博查 API 优先，失败降级浏览器双擎（360→头条）
 *   node search-router.mjs "查询词" --domain cn_tech         # 中文技术：掘金+CSDN API，失败降级浏览器
 *   node search-router.mjs "查询词" --domain en_tech         # 英文技术：arXiv+GitHub+HN API
 *   node search-router.mjs "查询词" --tier3                  # 强制浏览器层
 *   node search-router.mjs "查询词" --no-bocha               # general 跳过博查直走浏览器
 *   node search-router.mjs "查询词" --engine toutiao         # 强制头条引擎（测试热备用）
 *   node search-router.mjs "查询词" --json                   # 原始 JSON 输出
 *   node search-router.mjs "查询词" --limit 10               # 结果条数（默认 6）
 */

import { search } from './core/search.mjs';

function parseArgs(argv) {
  const args = { query: [], domain: 'general', tier3: false, noBocha: false, engine: 'auto', limit: 6, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--domain') args.domain = argv[++i];
    else if (a === '--engine') args.engine = argv[++i];
    else if (a === '--limit') args.limit = Number(argv[++i]);
    else if (a === '--tier3') args.tier3 = true;
    else if (a === '--no-bocha') args.noBocha = true;
    else if (a === '--json') args.json = true;
    else if (a === '--help' || a === '-h') { console.log('用法: node search-router.mjs "查询词" [--domain cn_tech|en_tech|general] [--tier3] [--no-bocha] [--engine 360|toutiao] [--limit N] [--json]'); process.exit(0); }
    else args.query.push(a);
  }
  args.query = args.query.join(' ').trim();
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.query) { console.error('用法: node search-router.mjs "查询词" [--domain cn_tech|en_tech|general] [--tier3] [--engine 360|toutiao] [--limit N] [--json]'); process.exit(1); }

  let route, results;
  try {
    ({ route, results } = await search(args.query, args));
  } catch (e) {
    console.error(`浏览器检索失败: ${e.message}`);
    process.exit(2);
  }

  if (args.json) { console.log(JSON.stringify({ query: args.query, route, results }, null, 2)); return; }
  if (!results.length) { console.log('无结果'); return; }
  console.log(`查询: ${args.query}  |  路由: ${route.join(' → ')}  |  ${results.length} 条\n`);
  results.forEach((r, i) => {
    console.log(`${i + 1}. [${r.source}] ${r.title}\n   ${r.url}`);
    if (r.snippet) console.log(`   ${r.snippet.slice(0, 160)}${r.snippet.length > 160 ? '…' : ''}`);
    console.log('');
  });
}

main().catch(e => { console.error(`错误: ${e.message}`); process.exit(1); });
