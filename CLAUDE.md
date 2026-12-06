# agent-search — 项目规则

两套代码路径共享检索逻辑：CLI（本地，带浏览器兜底）和云端 HTTP API（公网，按次付费，Machine Pay / HTTP 402）。

## 硬边界

- `core/search.mjs`、`core/providers.mjs` 是两条路径的共享层，改动必须同时跑 CLI 回归（见下方命令）和 `node --test`。
- 云端代码路径（`server/**`）禁止调用 `providers.searchBocha`（文件兜底版），只能用 `providers.searchBochaEnvOnly`（只认环境变量，函数体内没有文件读取调用）。禁止读取、打印、复制或移动 `.bocha-key`。
- 云端不暴露 `--tier3` / `--engine` / `--no-bocha`。`server/app.mjs` 的 `validateQuery` 只认 `q` / `domain` / `limit` 三个查询参数，新增查询参数前先确认不会意外打开浏览器层或绕过计价。
- 密钥与配置只从环境变量读取（见 `server/env.mjs` 的 `REQUIRED_ENV_KEYS`），启动时逐项校验，日志和报错只能输出 `CONFIGURED`/`MISSING`，不能回显取值。改 `server/env.mjs` 时保持这条约束。
- 价格（`PRICE_GENERAL` / `PRICE_CN_TECH` / `PRICE_EN_TECH`）必须两位小数、大于 0、不超过 50，缺失或格式不对时服务拒绝启动（`server/pricing.mjs`），不编造默认价。
- 订单状态机只能 `PENDING → FULFILLING → FULFILLED / REFUND_DUE`，抢占用带 `WHERE status='PENDING'` 的原子 UPDATE（`server/orders.mjs` 的 `claimForFulfilling`），且必须发生在检索执行之前。改这部分逻辑前先读 `docs/architecture.md` 的状态机小节。
- 有凭证时按**请求指纹**（不是凭证里的 `trade_no`）查本地订单——`trade_no` 是支付宝交易号，不是本地单号。这条不写进代码注释容易被后人改错，细节见 `docs/architecture.md`。
- `node:sqlite` 用的是实验性 API（Node v22.23.2 下已验证可用但有 `ExperimentalWarning`），用了 `PRAGMA journal_mode=WAL` + `busy_timeout=5000` 才能在真实并发下不抛 `database is locked`。换存储方案前先确认这两条 PRAGMA 的替代方案。
- 单元测试禁止发出真实网络请求（支付宝、博查都要走依赖注入的 fake）。

## 命令速查

```bash
node --test                              # 全部单测，42 项
node search-router.mjs "查询词" --json    # CLI 回归，输出格式必须和重构前一致
node server/index.mjs                     # 启动云端服务，缺环境变量会直接退出
```

## 环境变量

`ALIPAY_APP_ID`、`ALIPAY_APP_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY`、`ALIPAY_GATEWAY`、`ALIPAY_SERVICE_ID`、`BOCHA_API_KEY`、`PRICE_GENERAL`、`PRICE_CN_TECH`、`PRICE_EN_TECH`、`PORT`、`DB_PATH`。全部必填，见 `server/env.mjs`。

CLI 浏览器层有两个**可选**覆盖（非必填，`core/providers.mjs` 的 `resolvePlaywright` 读取）：`PLAYWRIGHT_CORE_PATH` 直接指向 playwright-core 的 `index.js`；`NPM_CACHE_NPX_DIR` 指定 npx 缓存目录。改这段保持"环境变量优先、默认兜底"，别又把路径写死。

## 深入文档

| 要做什么 | 看哪份 |
|---|---|
| 理解 402 状态机、订单表、指纹设计 | [docs/architecture.md](docs/architecture.md) |
| 部署、起服务、排障、环境变量 | [docs/operator-runbook.md](docs/operator-runbook.md) |
| 接入这个 API（买方视角，curl / 错误码） | [docs/integration-guide.md](docs/integration-guide.md) |
| 原始需求与未决问题 | [docs/superpowers/specs/2026-10-25-machine-pay-design.md](docs/superpowers/specs/2026-10-25-machine-pay-design.md) |
| 实现时敲定的接口形状（给维护者看） | [docs/superpowers/specs/interfaces-notes.md](docs/superpowers/specs/interfaces-notes.md) |
