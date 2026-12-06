# agent-search

> 面向 AI Agent 的联网检索路由 —— CLI 零配置即用，HTTP API 按次付费。
> *A search router for AI agents — zero-config local CLI, plus a metered pay-per-call HTTP API.*

[![CI](https://github.com/huang-yi-dae/agent-search/actions/workflows/ci.yml/badge.svg)](https://github.com/huang-yi-dae/agent-search/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5.0-339933)](https://nodejs.org/)

**一句话定位 / In one line:** 一个零第三方依赖框架的 Node.js 检索路由器，把博查、掘金、CSDN、arXiv、GitHub、Hacker News 和浏览器兜底层编排成统一的可编程接口，并以支付宝 Machine Pay（HTTP 402）对外提供按次计费的检索 API。

---

## 目录 / Contents

- [特性](#特性--features)
- [技术栈](#技术栈--tech-stack)
- [目录结构](#目录结构--project-layout)
- [快速开始](#快速开始--quick-start)
- [环境变量](#环境变量--environment-variables)
- [运行测试](#运行测试--running-tests)
- [云端 API](#云端-api--cloud-api)
- [已实现功能](#已实现功能--implemented-features)
- [已知限制](#已知限制--known-limitations)
- [文档](#文档--documentation)
- [License](#license)

---

## 特性 / Features

**本地 CLI（零配置）**

- 一条命令跑通检索：`node search-router.mjs "查询词"`
- 三层降级链：博查 API → 免密钥公开 API（掘金 / CSDN / arXiv / GitHub / HN）→ 浏览器兜底（360 → 头条）
- 浏览器兜底层用 Playwright 驱动系统 Chrome，直接从 `data-mdurl` 提取原始链接，绕开跳转风控

**云端 HTTP API（按次付费）**

- 支付宝 Machine Pay 收款，用 HTTP 402 语义实现「先付款后取货」
- **防重放**：一笔支付只能兑换一次检索结果，且只能用于发起支付时的那个查询
- **原子状态机**：`PENDING → FULFILLING → FULFILLED / REFUND_DUE`，抢占用带 `WHERE status='PENDING'` 的原子 UPDATE，且发生在执行检索之前
- **配置即校验**：启动时逐项检查环境变量，只输出 `CONFIGURED` / `MISSING`，绝不回显取值
- 失败语义清晰：已付款但检索失败 → `502` + `REFUND_DUE` 订单标记，响应体带 `trade_no` 供人工退款

**工程**

- 42 项单元测试，全部离线运行，不发任何真实网络请求（支付宝 / 博查均走依赖注入的 fake）
- 零运行时框架依赖：只用 Node.js 内置的 `node:test`、`node:http`、`node:sqlite`
- GitHub Actions CI：装依赖 → 跑测试，Node 22 / 24 双版本矩阵

## 技术栈 / Tech Stack

| 层 | 选型 | 说明 |
|---|---|---|
| 运行时 | Node.js ≥ 22.5.0 (ESM) | 需要内置 `node:sqlite` |
| HTTP | `node:http` | 无 Express / Koa |
| 测试 | `node:test` + `node:assert` | 无 Jest / Vitest |
| 存储 | `node:sqlite` (WAL) | 订单表，实验性 API |
| 支付 | `alipay-sdk` 4.14.0 | 唯一运行时依赖 |
| 浏览器 | `playwright-core`（可选） | 走 npx 缓存或 `PLAYWRIGHT_CORE_PATH` 解析 |

## 目录结构 / Project Layout

```
agent-search/
├─ search-router.mjs           # CLI 外壳：参数解析与打印，调用 core/search.mjs
├─ core/
│  ├─ search.mjs               # 纯函数 search(query, opts, deps) -> { route, results }
│  └─ providers.mjs            # 博查 / 掘金 / CSDN / arXiv / GitHub / HN / 浏览器兜底实现
├─ server/
│  ├─ index.mjs                # HTTP 入口：读环境变量、校验、组装依赖、起 node:http 服务
│  ├─ app.mjs                  # 402 状态机，依赖全部注入（search/alipay/orders/pricing/clock/ratelimit）
│  ├─ env.mjs                  # 环境变量校验，只报告 CONFIGURED / MISSING
│  ├─ orders.mjs               # 订单表，node:sqlite 实现（WAL + busy_timeout）
│  ├─ orders-memory.mjs        # 同接口的内存实现，供 app.mjs 单测使用
│  ├─ pricing.mjs              # 价格表与格式校验
│  ├─ ratelimit.mjs            # 按 IP 的固定窗口限流
│  └─ alipay/
│     ├─ client.mjs            # 真实支付宝客户端（alipay-sdk 的 exec 通用调用）
│     └─ fake.mjs              # 测试替身，无真实网络请求
├─ test/                       # node --test，42 项
├─ test-helpers/
│  └─ claim-worker.mjs         # 并发抢占测试用的 worker 线程
├─ docs/                       # 架构 / 接入 / 运维文档与设计规格
├─ .github/workflows/ci.yml    # CI：装依赖 → 跑测试
├─ .env.example                # 环境变量示例（占位值，不含任何真实凭据）
├─ package.json
└─ package-lock.json
```

## 快速开始 / Quick Start

```bash
git clone https://github.com/huang-yi-dae/agent-search.git
cd agent-search
npm ci
```

### 跑本地 CLI

```bash
node search-router.mjs "查询词"                            # general：博查优先，失败降级浏览器（360 → 头条）
node search-router.mjs "查询词" --no-bocha                 # general：跳过博查，直走 360
node search-router.mjs "查询词" --domain cn_tech           # 中文技术：掘金 + CSDN，结果不足自动降级浏览器
node search-router.mjs "查询词" --domain en_tech           # 英文技术：arXiv + GitHub + HN
node search-router.mjs "查询词" --tier3                    # 强制浏览器层
node search-router.mjs "查询词" --engine toutiao           # 强制头条引擎
node search-router.mjs "查询词" --limit 10 --json          # 控制条数 / 输出原始 JSON
```

`--domain cn_tech` 与 `--domain en_tech` 走的免密钥公开 API（掘金 / CSDN / arXiv / GitHub / HN）**无需任何 key 即可使用**。`general` 域优先使用博查，读取顺序为 `BOCHA_API_KEY` 环境变量 → 项目根目录的 `.bocha-key` 文件（该文件已被 `.gitignore` 忽略，请自行创建且不要提交）。

### 启动云端服务

```bash
cp .env.example .env    # 然后填入真实值，或改用环境变量注入
node server/index.mjs
```

服务启动时会逐行打印每个环境变量的 `CONFIGURED` / `MISSING` 状态；任一项 `MISSING` 或格式非法，进程以非零退出码结束。**任何情况下日志都不会回显变量取值。**

## 环境变量 / Environment Variables

云端服务的 **11 个变量全部必填**，缺一即拒绝启动（校验逻辑见 `server/env.mjs`）。

| 变量名 | 必填 | 用途 | 示例占位值 |
|---|---|---|---|
| `ALIPAY_APP_ID` | 是 | 支付宝开放平台应用 ID | `your-alipay-app-id` |
| `ALIPAY_APP_PRIVATE_KEY` | 是 | 应用私钥（PEM 全文） | `-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAK...\n-----END RSA PRIVATE KEY-----` |
| `ALIPAY_PUBLIC_KEY` | 是 | 支付宝公钥（PEM 全文） | `-----BEGIN PUBLIC KEY-----\nMFwwDQYJKoZIhvcNAQEBBQADSwAw...\n-----END PUBLIC KEY-----` |
| `ALIPAY_GATEWAY` | 是 | 支付宝网关地址（沙箱 / 生产） | `https://openapi-sandbox.dl.alipaydev.com/gateway.do` |
| `ALIPAY_SERVICE_ID` | 是 | Machine Pay 的 `service_id` | `your-service-id` |
| `BOCHA_API_KEY` | 是 | 博查 Web Search API key（云端**只认环境变量**，不读 `.bocha-key` 文件） | `sk-your-bocha-api-key` |
| `PRICE_GENERAL` | 是 | `general` 域单价（元），两位小数，`>0` 且 `≤50` | `0.05` |
| `PRICE_CN_TECH` | 是 | `cn_tech` 域单价（元），同上约束 | `0.10` |
| `PRICE_EN_TECH` | 是 | `en_tech` 域单价（元），同上约束 | `0.10` |
| `PORT` | 是 | HTTP 监听端口 | `8787` |
| `DB_PATH` | 是 | SQLite 订单库文件路径，建议放持久卷 | `./orders.sqlite` |
| `TRUST_PROXY_HEADER` | 否 | 允许信任的代理头名（如 `X-Forwarded-For`）；留空则只用 socket 的 `remoteAddress` | `X-Forwarded-For` |
| `PLAYWRIGHT_CORE_PATH` | 否 | 指向 `playwright-core` 的 `index.js`，仅 CLI 浏览器层用 | `/path/to/playwright-core/index.js` |
| `NPM_CACHE_NPX_DIR` | 否 | npx 缓存目录，仅 CLI 浏览器层用 | `/path/to/_npx` |

> **凭据获取方式 / How to obtain credentials**
> - 支付宝应用 ID、私钥、公钥、网关地址、service_id：支付宝开放平台 → 你的应用 → 开发设置 / AI 付（Machine Pay）产品页。
> - `BOCHA_API_KEY`：博查 AI 开放平台控制台 <https://open.bochaai.com/dashboard> 自助申请。
> - **本仓库不包含任何真实凭据**。`.bocha-key`、`.env`、`*.pem` 等已被 `.gitignore` 忽略；模板见 `.env.example`。

## 运行测试 / Running Tests

```bash
npm test          # 等价于 node --test
```

42 项测试，全部离线：

| 测试文件 | 覆盖内容 |
|---|---|
| `test/core-search.test.mjs` | 路由与降级链、纯函数不写 stdout / 不 exit |
| `test/app-main-path.test.mjs` | 402 → 200 主路径、订单置 `FULFILLED` |
| `test/app-failures.test.mjs` | 参数错误 400、限流 429、网关不可用 503、检索失败 502 + `REFUND_DUE` |
| `test/app-antireplay.test.mjs` | 订单复用、凭证重放、并发抢占、跨查询盗用、订单过期 |
| `test/orders-sqlite.test.mjs` | 订单表 CRUD、状态与过期判定 |
| `test/orders-sqlite-concurrency.test.mjs` | 20 个真实 OS 线程抢同一订单，断言恰好 1 个赢家 |
| `test/env-validation.test.mjs` | 缺失变量导致启动失败、报告绝不泄露取值 |
| `test/ratelimit.test.mjs` | 固定窗口限流 |
| `test/alipay-client.test.mjs` | 支付宝客户端参数拼装与错误映射（不连真实网关） |
| `test/cloud-no-bocha-file.test.mjs` | 云端路径结构上不可能读到 `.bocha-key` 文件 |
| `test/server-index.test.mjs` | 进程级启动校验 + `/healthz`、`/v1/pricing` 冒烟 |

## 云端 API / Cloud API

| 路径 | 方法 | 说明 | 付费 |
|---|---|---|---|
| `/v1/search` | GET | 检索 | 是 |
| `/v1/pricing` | GET | 价格表 | 否 |
| `/healthz` | GET | 存活探针 | 否 |

`GET /v1/search` 参数：`q`（必填，1–200 字符，无控制字符）、`domain`（`general` 默认 / `cn_tech` / `en_tech`）、`limit`（1–10，默认 6，越界直接 400，不静默截断）。

流程：首次请求不带凭证 → 返回 `402` 与订单信息 → 完成支付宝付款拿到 payment proof → **原样重放同一个请求**（method / path / query 必须完全一致）并带上 `Payment-Proof` 头 → 返回 `200` 与检索结果。

状态码约定：`400` 参数错 · `402` 需付款或凭证无效 · `429` 限流（默认每 IP 每分钟 20 次）· `502` 已付款但检索失败（订单置 `REFUND_DUE`，需人工退款）· `503` 支付宝网关不可用。

完整接入说明见 [docs/integration-guide.md](docs/integration-guide.md)。

## 已实现功能 / Implemented Features

- ✅ 三域检索路由：`general` / `cn_tech` / `en_tech`，共享同一套 `core/search.mjs` 逻辑
- ✅ 免密钥公开 API 集成：掘金、CSDN、arXiv、GitHub REST、Hacker News Algolia
- ✅ 博查 Web Search API 接入（CLI 走文件兜底，云端只认环境变量）
- ✅ Playwright 浏览器兜底层（360 → 头条热备），专用持久化 profile，不含登录态
- ✅ HTTP 402 / Machine Pay 支付状态机，含 15 分钟订单 TTL
- ✅ 基于请求指纹的防重放：支付凭证与「发起支付的那个查询」绑定
- ✅ SQLite 订单持久化（WAL + `busy_timeout`），原子抢占防并发双花
- ✅ 按 IP 固定窗口限流
- ✅ 检索失败自动标记 `REFUND_DUE`，响应带 `trade_no` 供人工退款
- ✅ 启动时环境变量逐项校验，日志零回显
- ✅ 42 项离线单元测试 + GitHub Actions CI

## 已知限制 / Known Limitations

**云端服务**

- 没有浏览器兜底层（Tier 3），降级链比本地 CLI 短，极端情况下失败率更高。502 表示已付款但检索失败。
- 第一版不做自动退款，`REFUND_DUE` 订单需人工在支付宝后台处理。
- `alipay-sdk` 的 `exec` 通用调用能否打通 Machine Pay 专用方法**尚未在沙箱验证**；402 响应头 `amtPaymentLink` 与 `Payment-Needed` 当前两个都发（哪个被买方 CLI 识别待确认）。详见 `docs/architecture.md` 的「未决问题」。
- `node:sqlite` 在 Node 22 上是实验性 API，启动会打印 `ExperimentalWarning: SQLite is an experimental feature`，这是预期行为。
- 需要反向代理（Caddy / Nginx）终止 TLS，服务本身只监听内网端口。

**本地 CLI**

- 博查对部分查询的 `summary` 会返回边角料，也可能漏掉正主文章；同一查询 360 往往更准。默认走博查，用 `--no-bocha` 强制走 360 做对比。
- 浏览器兜底层每次冷启动约 5–15 秒；`playwright-core` 默认从本机 npx 缓存目录解析，换机用 `PLAYWRIGHT_CORE_PATH` 或 `NPM_CACHE_NPX_DIR` 覆盖。
- 头条兜底引擎的卡片式结果 URL 可能指向账号页而非文章页（标题和摘要有用）。
- arXiv 有速率限制（429），连续查询需间隔几秒；GitHub 未认证搜索 API 限 10 次/分钟。

## 文档 / Documentation

| 想做什么 | 看哪份 |
|---|---|
| 理解 402 状态机、订单表、指纹设计 | [docs/architecture.md](docs/architecture.md) |
| 部署、起服务、排障 | [docs/operator-runbook.md](docs/operator-runbook.md) |
| 作为调用方接入 API（curl / 错误码） | [docs/integration-guide.md](docs/integration-guide.md) |
| 原始需求与未决问题 | [docs/superpowers/specs/2026-10-25-machine-pay-design.md](docs/superpowers/specs/2026-10-25-machine-pay-design.md) |
| 实现时敲定的接口形状 | [docs/superpowers/specs/interfaces-notes.md](docs/superpowers/specs/interfaces-notes.md) |
| 本仓库的开发约定 | [CLAUDE.md](CLAUDE.md) |

## License

[MIT](LICENSE) © 2026 huang-yi-dae
