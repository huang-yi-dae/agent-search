# 架构

## 总览

```
agent-search/
├─ search-router.mjs        # CLI 外壳：参数解析 + 打印，调用 core/search.mjs
├─ core/
│  ├─ search.mjs             # 纯函数 search(query, opts, deps) -> { route, results }
│  └─ providers.mjs          # 博查 / 掘金 / CSDN / arXiv / GitHub / HN / 浏览器兜底的真实实现
├─ server/
│  ├─ index.mjs              # HTTP 入口：读环境变量、校验、组装依赖、起 node:http 服务器
│  ├─ app.mjs                # 402 状态机，只依赖注入的 { search, alipay, orders, pricing, clock, ratelimit }
│  ├─ env.mjs                # 环境变量校验，只报告 CONFIGURED/MISSING
│  ├─ orders.mjs             # 订单表，node:sqlite 实现
│  ├─ orders-memory.mjs      # 同接口的内存实现，供 app.mjs 单测用
│  ├─ pricing.mjs            # 价格表 + 格式校验
│  ├─ ratelimit.mjs          # 按 IP 固定窗口限流
│  └─ alipay/
│     ├─ client.mjs          # 真实支付宝客户端（alipay-sdk 的 exec 通用调用）
│     └─ fake.mjs            # 测试替身，无真实网络请求
├─ test/                     # node --test，42 项
├─ test-helpers/
│  └─ claim-worker.mjs       # 并发抢占测试用的 worker 线程
└─ docs/                     # 架构 / 接入 / 运维文档与设计规格
```

`core/search.mjs` 是 CLI 和云端共享的唯一检索逻辑，两边只是注入了不同的 `deps`：CLI 默认用真实 provider（含浏览器兜底），云端（`server/index.mjs` 的 `buildCloudSearch`）不提供 `browser`，调用会直接抛错，交给 `app.mjs` 的检索失败分支处理。

## 402 状态机（`server/app.mjs`）

对 `GET /v1/search`：

1. **参数校验**（`validateQuery`）。`q` 1-200 字符、无控制字符；`domain` 限 `general`/`cn_tech`/`en_tech`；`limit` 限 1-10 整数。不合法 → 400，不创建订单、不调支付宝。
2. **限流检查**（按 IP，默认每分钟 20 次）。超限 → 429，不调支付宝。
3. **请求头没有 `Payment-Proof`**：
   - 计算规范化请求指纹（见下）。
   - 若存在同指纹、未过期、`PENDING` 的订单，直接复用，不再调 `precreate`。
   - 否则本地建单，调支付宝 `precreate`，保存 `amt_pre_pay_id`，返回 402（`amtPaymentLink` 和 `Payment-Needed` 两个响应头都发，哪个有效待沙箱联调确认）。
4. **有 `Payment-Proof`**：
   - Base64 解码、JSON 解析，取 `protocol.payment_proof` / `protocol.trade_no` / `method.client_session`。任一缺失或解析失败 → 402（不是 500）。
   - **按请求指纹**（不是凭证里的 `trade_no`）查本地订单——这是规格文档没写死、实现时敲定的关键细节：凭证里的 `trade_no` 是支付宝交易号，不是本地单号，查不到也不该拿来查。这样"拿 A 查询的凭证请求 B 查询"会因为 B 自己的指纹对应不上 A 的订单而正确返回 402。
   - 订单必须存在、未过期、状态为 `PENDING`，否则 402。
   - 调支付宝 `verify`：要求 `active === true`、`amount` 与本地订单逐字符一致、`out_trade_no` 一致，否则 402。网关调用失败（precreate 或 verify 阶段）→ 503。
   - 用 SQLite 原子 `UPDATE orders SET status='FULFILLING' WHERE out_trade_no=? AND status='PENDING' AND expires_at>?` 抢占订单。影响行数为 0 视为重放或过期，返回 402。**这一步必须发生在执行检索之前**，是防止同一凭证并发拿到两次 200 的唯一保证。
   - 执行检索。全部失败 → 订单置 `REFUND_DUE`，返回 502 + `trade_no`，该订单不能再被使用。成功 → 订单置 `FULFILLED`，返回 200。

HTTP 码约定：400 参数错 · 402 需付款或凭证无效 · 429 限流 · 502 检索失败(已付款) · 503 支付宝不可用(未付款)。

## 订单表（`server/orders.mjs`）

SQLite，启用 `PRAGMA journal_mode=WAL` + `PRAGMA busy_timeout=5000`——默认配置在真实多连接并发写时会直接抛 `SQLITE_BUSY`/`database is locked`，不会排队，这两条 PRAGMA 是让并发抢占正确工作的必要条件，不是可选优化。

| 列 | 说明 |
|---|---|
| `out_trade_no` | 主键，本地生成 |
| `fingerprint` | `sha256(method + '\n' + path + '\n' + 'domain=..&limit=..&q=..')`，固定键顺序，缺省补全(`domain=general, limit=6`) |
| `amount` | 字符串，两位小数 |
| `amt_pre_pay_id` | 预下单号 |
| `trade_no` | 付款后写入，唯一索引 |
| `status` | `PENDING / FULFILLING / FULFILLED / REFUND_DUE` |
| `expires_at` / `created_at` | 毫秒时间戳 |

`claimForFulfilling` 的原子性已用真实 OS 线程验证（`test/orders-sqlite-concurrency.test.mjs`：20 个并发线程抢同一笔订单，断言恰好 1 个成功）。

## 密钥与配置边界

- 云端代码路径只能用 `core/providers.mjs` 的 `searchBochaEnvOnly`（只读 `BOCHA_API_KEY` 环境变量，函数体内没有任何文件读取调用）。CLI 用的 `searchBocha` 保留文件兜底（`.bocha-key`），两者物理上是不同函数，不是同一函数的参数开关。
- 所有密钥/配置走 `server/env.mjs` 的 `validateEnv`，启动时逐项输出 `CONFIGURED`/`MISSING`，不回显任何取值。

## 未决问题

见 [superpowers/specs/2026-10-25-machine-pay-design.md](superpowers/specs/2026-10-25-machine-pay-design.md) 第 13 节：402 响应头选哪个、`alipay-sdk` 的 `exec` 能否真打通 Machine Pay 专用方法、沙箱网关地址、个人开发者入驻、备案——这 5 项都需要沙箱联调才能确认，当前实现把它们都做成可配置，不是已验证通过。
