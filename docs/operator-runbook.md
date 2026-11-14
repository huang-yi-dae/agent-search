# 运维手册

## 环境要求

- Node.js ≥ 22.5（`node:sqlite` 需要；当前在 v22.23.2 验证可用，会打印 `ExperimentalWarning: SQLite is an experimental feature`，这是预期行为，不是报错）
- `npm install` 装一次 `alipay-sdk@4.14.0`

## 环境变量（全部必填，缺一个启动直接退出）

| 变量 | 说明 |
|---|---|
| `ALIPAY_APP_ID` | 支付宝应用 ID |
| `ALIPAY_APP_PRIVATE_KEY` | 应用私钥（PEM 字符串） |
| `ALIPAY_PUBLIC_KEY` | 支付宝公钥 |
| `ALIPAY_GATEWAY` | 支付宝网关地址（沙箱/生产） |
| `ALIPAY_SERVICE_ID` | Machine Pay 的 service_id |
| `BOCHA_API_KEY` | 博查 Web Search API key（云端只认这个，不读 `.bocha-key` 文件） |
| `PRICE_GENERAL` / `PRICE_CN_TECH` / `PRICE_EN_TECH` | 各 domain 单价，字符串两位小数，如 `"0.05"`，必须 >0 且 ≤50 |
| `PORT` | 监听端口 |
| `DB_PATH` | SQLite 订单库文件路径，建议放持久卷（重启不丢订单） |

启动时会在 stdout 逐行输出每个变量是 `CONFIGURED` 还是 `MISSING`，**不会输出任何取值**。看到任意一项 `MISSING`，进程会以非零退出码结束。

## 启动

```bash
node server/index.mjs
```

成功会打印 `agent-search cloud server listening on :<PORT>`。

## 冒烟测试

```bash
curl http://localhost:8787/healthz
curl http://localhost:8787/v1/pricing
curl "http://localhost:8787/v1/search?q=测试"   # 预期 402，返回订单信息；没配好支付宝网关会是 503
```

## 反向代理

部署在 Caddy / Nginx 之后终止 TLS，服务本身只监听内网端口。取客户端 IP 时只信任配置的代理头（`TRUST_PROXY_HEADER` 环境变量，默认不信任任何代理头，直接用 socket 的 `remoteAddress`）。

## 故障排查

| 现象 | 可能原因 | 怎么查 |
|---|---|---|
| 启动即退出，stdout 有 `MISSING` | 环境变量没配全 | 看 stdout 的逐项报告，不会告诉你值，只告诉你哪个变量缺 |
| `/v1/search` 一直 503 | `ALIPAY_GATEWAY` 不通或密钥格式错 | `server/alipay/client.mjs` 把所有"拿不到可用响应"的情况（网络错误、签名失败、网关超时）统一映射成 503，排查时先确认网关地址能通、私钥是真实 PEM 不是占位符 |
| `/v1/search` 一直 402 即便带了凭证 | 凭证里的 `trade_no` 和本地指纹不匹配，或订单过期(默认 15 分钟 TTL) | 检查买方是否原样重放了同一个请求（method/path/query 一致）；查 `DB_PATH` 里 `orders` 表对应 `out_trade_no` 的 `status` 和 `expires_at` |
| 日志里出现 `REFUND_DUE` | 已付款但检索全部失败 | 第一版不做自动退款，需要人工去支付宝后台按 `trade_no` 退款；该订单不会再被使用 |
| SQLite 报 `database is locked` | 不应该发生——已配置 WAL + busy_timeout | 如果真的出现，先确认 `DB_PATH` 指向的文件系统支持 WAL（某些网络盘不支持），不要先怀疑并发逻辑 |

## 已知限制

- 云端没有浏览器兜底层（Tier 3），降级链比本地 CLI 短，失败概率更高——定价和 SLA 描述要诚实体现这点。
- 第一版不做自动退款，`REFUND_DUE` 订单需要人工在支付宝后台处理。
- 未经沙箱联调确认的项见 [architecture.md](architecture.md#未决问题)。
