# agent-search 云端版 · Machine Pay 接入设计

日期：2026-10-25　状态：待用户审阅　目标赛事：PAYATHON 2026（支付宝 AI 付）

## 1. 目标

把 agent-search 的检索能力部署成公网 HTTP API。调用方（Agent）每次请求付一次钱，不注册、不持有任何搜索 key。收款走支付宝 AI 付的 Machine Pay（HTTP 402 方案，A2M）。

成功标准：
1. 官方买方 CLI `alipay-bot` 能在沙箱中自动完成「请求 → 402 → 付款 → 带凭证重试 → 200」全流程。
2. 一笔支付只能换一次检索结果，不能被重放，也不能拿去换另一个查询。
3. 本地 CLI `node search-router.mjs ...` 的行为与重构前完全一致。

## 2. 非目标

- 不做账号、充值、点数、订阅（那是 Token Pay / Vibe Pay 的范畴）。
- 不把浏览器兜底层（Tier 3）搬上云。
- 不做前端页面。
- 不上架 Skill 商品。Skill Pay 卖的是 Skill 本身，和本方案是两个产品。

## 3. 事实依据

已读官方文档（2026-10-25 抓取）：
- 产品定位与时序：[AI 按量付费接入指南](https://aipay.alipay.com/docs/ai-receive/MACHINE_PAY.html)。
- 预下单 `alipay.aipay.agent.payment.precreate`：业务参数 `out_trade_no / service_id / goods_name / amount / pay_before / currency`，各字段最长 32 字符，`amount` 不超过 50 元，币种仅 CNY。
- 验证 `alipay.aipay.agent.payment.verify`：入参 `trade_no / payment_proof / client_session`，返回 `active / amount / out_trade_no / trade_no / resource_id`。
- 买方侧：官方 `alipay/payment-skills` 的 `alipay-bot 402-buyer-pay`，重试时必须原样重放同一个 URL、方法、请求体、请求头。

未验证，实现时必须在沙箱里确认（见 §13）：
- 402 响应头用 `amtPaymentLink` 还是 `Payment-Needed`。卖方指南写前者，产品页演示和买方文档写后者。
- 预下单没有 `resource_id` 入参，验证却返回 `resource_id`，两者关系不明。本设计因此不依赖它，改用本地订单表绑定（§7）。
- 沙箱网关地址、个人开发者能否入驻、是否需要网站备案。

## 4. 总体架构

```
agent-search/
├─ search-router.mjs        # 原 CLI 外壳，行为不变，只负责参数解析与打印
├─ core/
│  ├─ search.mjs            # 纯函数 search(query, opts) -> { route, results }，不 exit、不写 stdout
│  └─ providers.mjs         # 博查 / 掘金 / CSDN / arXiv / GitHub / HN
├─ server/
│  ├─ index.mjs             # HTTP 入口，读环境变量，组装依赖
│  ├─ app.mjs               # 路由 + 402 状态机，依赖全部注入，便于测试
│  ├─ orders.mjs            # 订单表（SQLite，node:sqlite）
│  ├─ pricing.mjs           # 价格表
│  ├─ ratelimit.mjs         # 按 IP 限流
│  └─ alipay/
│     ├─ client.mjs         # 真实现：RSA2 签名 + 调网关
│     └─ fake.mjs           # 测试替身
└─ test/                    # node --test
```

分层原则：`app.mjs` 只依赖 `{ search, alipay, orders, pricing, clock, ratelimit }` 这几个接口。真实支付宝、真实博查都不出现在单元测试里。

## 5. 对外接口

| 路径 | 说明 | 付费 |
|---|---|---|
| `GET /v1/search?q=<词>&domain=general\|cn_tech\|en_tech&limit=<1..10>` | 检索 | 是 |
| `GET /healthz` | 存活探针 | 否 |
| `GET /v1/pricing` | 返回价格表和计费说明 | 否 |

云端不暴露 `--tier3`、`--engine`、`--no-bocha`。`domain` 缺省为 `general`，`limit` 缺省 6、上限 10，越界直接 400（不静默截断）。

成功响应 200：

```json
{ "query": "...", "route": ["bocha"], "results": [{ "source": "bocha", "title": "...", "url": "...", "snippet": "..." }], "billing": { "amount": "0.05", "currency": "CNY", "trade_no": "..." } }
```

## 6. 402 状态机

对 `GET /v1/search`：

1. 参数校验。不合法返回 400，**不创建订单、不调支付宝**。
2. 限流检查。超限返回 429。
3. 请求头没有 `Payment-Proof`：
   1. 计算规范化请求指纹（§7）。
   2. 若存在同指纹、未过期、未支付的订单，复用它，不再调预下单。
   3. 否则建本地订单，调 `precreate`，保存 `amt_pre_pay_id`。
   4. 返回 402，设置支付宝要求的响应头，Body 为 JSON：金额、商品名、过期时间、订单号。
4. 有 `Payment-Proof`：
   1. Base64 解码，JSON 解析，取 `protocol.payment_proof`、`protocol.trade_no`、`method.client_session`。任一缺失或解析失败，返回 402（不是 500）。
   2. 查本地订单。订单必须存在、未过期、状态为 `PENDING`、指纹与本次请求一致。
   3. 调 `verify`。要求 `active === true`、`amount` 与订单金额逐字符一致、`out_trade_no` 等于本地订单号、`trade_no` 与凭证里的一致。
   4. 用 SQLite 单条 `UPDATE ... WHERE status='PENDING'` 抢占订单，抢占失败（受影响行数为 0）视为重放，返回 402。**抢占必须发生在执行检索之前。**
   5. 执行检索。成功则状态置 `FULFILLED`，返回 200。
   6. 检索全部失败：状态置 `REFUND_DUE`，返回 502，响应里带 `trade_no`。不得再次抢占或二次收费（§8）。

HTTP 错误码约定：400 参数错；402 需付款或凭证无效；429 限流；502 上游检索失败（已付款）；503 支付宝不可用（未付款）。

## 7. 订单与防重放

SQLite 表 `orders`：

| 列 | 说明 |
|---|---|
| `out_trade_no` | 主键，本地生成，≤32 字符，仅字母数字 |
| `fingerprint` | `sha256(method + path + 规范化 query)`，规范化指固定参数顺序并补全缺省值 |
| `amount` | 字符串，两位小数 |
| `amt_pre_pay_id` | 预下单号 |
| `trade_no` | 付款后写入，唯一索引 |
| `status` | `PENDING / FULFILLING / FULFILLED / REFUND_DUE / EXPIRED` |
| `expires_at / created_at` | 毫秒时间戳 |

要点：
- 指纹把一笔支付绑定到「这一个查询」。买方协议本来就要求原样重放请求，所以指纹一致是正常路径，不一致就是换查询白嫖，返回 402。
- 状态流转只允许 `PENDING → FULFILLING → FULFILLED / REFUND_DUE`，每次都是带 `WHERE status=` 的原子更新。
- 过期订单由请求路径惰性判定，不依赖定时任务。
- 数据库文件放在持久卷，进程重启后订单不丢。

## 8. 失败与退款

付了钱但检索全部失败，是本方案最大的信任风险。处理：
1. 检索层内部已有降级链（博查 → Tier 1 其他源）。云端没有 Tier 3，所以降级链更短，失败概率更高，要在价格和 SLA 描述里诚实写出。
2. 全部失败时订单置 `REFUND_DUE`，返回 502 + `trade_no`，由人工在支付宝后台退款。第一版不做自动退款，退款接口文档本次没读，不假设。
3. 日志里单独输出 `REFUND_DUE` 事件，便于每日清点。

## 9. 价格

`pricing.mjs` 是一张表，键为 `domain`，值为元（字符串）。**具体数字由用户填写**，原因：博查的真实单价我没有查到，定价必须高于上游成本。默认占位值写成环境变量 `PRICE_GENERAL / PRICE_CN_TECH / PRICE_EN_TECH`，缺失时服务拒绝启动，而不是用一个编造的默认价。

校验：价格必须是 `^\d+\.\d{2}$`，大于 0，不超过 50。

## 10. 配置与密钥

全部走环境变量，**不进代码、不进仓库、不进日志**：

`ALIPAY_APP_ID`、`ALIPAY_APP_PRIVATE_KEY`（或 `_PATH`）、`ALIPAY_PUBLIC_KEY`、`ALIPAY_GATEWAY`、`ALIPAY_SERVICE_ID`、`BOCHA_API_KEY`、`PRICE_*`、`PORT`、`DB_PATH`。

- 启动时逐项校验，只报告 `CONFIGURED` 或 `MISSING`，绝不回显取值。
- 本地开发用的 `.bocha-key` 文件（已被 .gitignore 忽略，不进仓库）。**上线前必须在博查控制台轮换一次 key**，新 key 只放服务器环境变量。云端代码路径不读取 `.bocha-key`。

## 11. 安全与滥用

- 未付款路径每次可能触发一次预下单，所以限流放在预下单之前，默认每 IP 每分钟 20 次，可配置。
- 请求里的 `q` 长度上限 200 字符，禁止控制字符。
- 响应里不回显任何上游 key、堆栈、内部路径。
- 部署在反向代理（Caddy / Nginx）之后终止 TLS；服务本身只监听内网端口。取客户端 IP 时只信任配置的代理头。
- 这是一个**对外公开、仅靠付款鉴权**的服务：没有账号体系，任何人都能请求，这是设计意图。`/healthz`、`/v1/pricing` 是公开且无敏感信息的。

## 12. 测试策略

用 `node --test`，不引入测试框架。先写失败的测试再写实现，一次一个行为。

必须覆盖：
1. 无凭证 → 402，调用了一次 precreate，响应头和 Body 正确。
2. 同一请求重复无凭证访问 → 复用订单，precreate 不再被调用。
3. 合法凭证 → 200，状态变 `FULFILLED`。
4. 凭证格式损坏（非 Base64、非 JSON、缺字段）→ 402，不是 500。
5. 同一凭证第二次使用 → 402，检索函数只被调用一次。
6. 并发：同一凭证同时发两次，只有一次返回 200。
7. 拿 A 查询的凭证请求 B 查询 → 402。
8. `verify` 返回 `active=false`、金额不符、`out_trade_no` 不符 → 402。
9. 订单过期 → 402。
10. 检索全部失败 → 502 + `REFUND_DUE`，且该订单不能再被使用。
11. 参数非法 → 400 且 precreate 未被调用。
12. 超限 → 429 且 precreate 未被调用。
13. 支付宝网关不可用 → 503。
14. 缺少必需环境变量 → 启动失败，输出里不含任何密钥取值。
15. 回归：`search-router.mjs` 在重构后，用假 provider 跑出与重构前一致的输出格式。

真实联调（沙箱）单独作为手动验收，不放进自动测试。

## 13. 沙箱联调中必须确认的未知项

| 问题 | 为什么重要 | 若结论是 X 则 |
|---|---|---|
| 402 响应头是 `amtPaymentLink` 还是 `Payment-Needed` | 买方 CLI 只认其一 | 两个头都发，实测后保留有效的 |
| 沙箱网关地址与是否需要特殊 app_id | 否则无法联调 | 写进部署文档 |
| `alipay-sdk` npm 包不含该接口 | 官方 Node SDK 搜不到 `aipay.agent.payment` | 用 `exec` 通用调用；不行就用 `node:crypto` 手写 RSA2 签名 |
| 个人开发者能否签约入驻 | 决定能否上线 | 走企业或个体户主体 |
| 网站是否需要备案 | 决定能否用国内服务器 | 改用境外机器或补备案 |
| `resource_id` 的来源 | 若可传入，可替代本地指纹做二次绑定 | 保留指纹为主，`resource_id` 作附加校验 |

## 14. 交付顺序（垂直切片）

1. 抽出 `core/search.mjs`，CLI 回归通过。
2. 用 `fake` 支付宝跑通 402 → 200 主路径（测试 1、3）。
3. 订单表与防重放（测试 2、5、6、7、9）。
4. 失败分支（测试 4、8、10、11、12、13）。
5. 真实 `alipay/client.mjs` + 沙箱联调。
6. 部署文档与 `alipay-bot` 端到端演示录屏脚本。
7. 获客：提交赛事作品页、README 英文版、一条可复制的「让 Agent 用我」提示词。

## 15. 对参赛的坦白

评审标准按报道看的是「能否拿到付费用户」。接通支付只是入场券。第 7 步的获客不能靠造数据，沙箱里的演示交易也不能算真实付费用户。真实用户从哪来，需要你自己决定，本设计不替你承诺。

