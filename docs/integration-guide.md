# 接入指南（买方视角）

agent-search 云端版是一个公网检索 API，每次成功检索收一次费，收款走支付宝 AI 付 Machine Pay（HTTP 402 方案）。不需要注册账号，不需要持有任何搜索 key。

## 接口

| 路径 | 方法 | 说明 | 付费 |
|---|---|---|---|
| `/v1/search` | GET | 检索 | 是 |
| `/healthz` | GET | 存活探针 | 否 |
| `/v1/pricing` | GET | 价格表 | 否 |

### `GET /v1/search`

参数：

| 参数 | 必填 | 说明 |
|---|---|---|
| `q` | 是 | 查询词，1-200 字符，不能含控制字符 |
| `domain` | 否 | `general`(默认) / `cn_tech` / `en_tech` |
| `limit` | 否 | 结果条数，1-10，默认 6，越界直接 400（不会静默截断） |

## 402 → 200 流程

1. 不带 `Payment-Proof` 请求头发起 `GET /v1/search?q=...`。
2. 收到 402，响应体包含 `amount`、`currency`、`goods_name`、`out_trade_no`、`expires_at`。响应头同时发了 `amtPaymentLink` 和 `Payment-Needed`（哪个是官方买方 CLI 认的那个，待沙箱联调确认，见下方「已知限制」）。
3. 用支付宝 AI 付完成付款，拿到 payment proof。
4. **原样重放第 1 步的请求**（同一个 method、path、query 参数），额外带上 `Payment-Proof` 请求头：

```
Payment-Proof: <base64(JSON)>
```

其中 JSON 结构为：

```json
{
  "protocol": { "payment_proof": "...", "trade_no": "..." },
  "method": { "client_session": "..." }
}
```

5. 收到 200，响应体：

```json
{
  "query": "...",
  "route": ["bocha"],
  "results": [{ "source": "bocha", "title": "...", "url": "...", "snippet": "..." }],
  "billing": { "amount": "0.05", "currency": "CNY", "trade_no": "..." }
}
```

## 关键约束

- **一笔支付只能用一次**：同一个 `Payment-Proof` 第二次请求会返回 402。
- **一笔支付只能用在原来那个查询上**：改了 `q`/`domain`/`limit` 再带着旧凭证请求会返回 402（服务端按请求指纹校验，不是按凭证）。
- **订单有过期时间**（`expires_at`，默认 15 分钟）：超时未付款重试会拿到新订单；超时后才带凭证来也会 402。
- 第 2 步和第 4 步之间，**请求的 method/path/query 必须完全一致**，否则指纹不匹配，凭证作废。

## 错误码

| 状态码 | 含义 | 是否已扣费 |
|---|---|---|
| 400 | 参数不合法（`q`/`domain`/`limit` 有一项不对） | 否 |
| 402 | 需要付款，或凭证无效/过期/已用过/对不上这次查询 | 否 |
| 429 | 限流（默认每 IP 每分钟 20 次） | 否 |
| 502 | 已付款，但检索全部失败。响应体带 `trade_no`，人工退款处理中 | **是** |
| 503 | 支付宝网关暂时不可用 | 否 |

## 已知限制

- 云端没有浏览器兜底层，降级链比桌面版短，极端情况下失败率会高于预期——遇到持续 502 建议换个查询词或稍后重试，不代表账户或凭证有问题。
- 402 响应头到底用哪个（`amtPaymentLink` / `Payment-Needed`）还没有沙箱环境验证，当前两个都发；如果你的客户端只认其中一个，欢迎反馈哪个有效。
