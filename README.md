# agent-search — 零密钥检索路由

为 Windows 11 桌面级 AI Agent 打造的联网检索工具。**零密钥、零配置、开箱即用。**

## 用法

```bash
node search-router.mjs "查询词"                          # general：博查优先，失败降级浏览器双擎（360→头条）
node search-router.mjs "查询词" --no-bocha               # general 跳过博查，直走 360
node search-router.mjs "查询词" --domain cn_tech         # 中文技术：掘金+CSDN API，结果不足自动降级浏览器
node search-router.mjs "查询词" --domain en_tech         # 英文技术：arXiv+GitHub+HN API
node search-router.mjs "查询词" --tier3                  # 强制浏览器层
node search-router.mjs "查询词" --engine toutiao         # 强制头条引擎
node search-router.mjs "查询词" --limit 10 --json        # 控制条数/原始 JSON
```

## 云端版（按次付费 API）

同一套检索逻辑也打包成了公网 HTTP API，调用方每次请求付一次钱（支付宝 AI 付 Machine Pay / HTTP 402 方案），不用注册、不用持有任何搜索 key。接入方法见 [docs/integration-guide.md](docs/integration-guide.md)，部署和运维见 [docs/operator-runbook.md](docs/operator-runbook.md)，内部设计见 [docs/architecture.md](docs/architecture.md)。

本节以下内容都是**本地 CLI**的用法，云端版不暴露 `--tier3` / `--engine` / `--no-bocha`。

## 架构（2026-10-12 全部实测验证）

| 层 | 通道 | 状态 |
|---|---|---|
| general 中文全网 | 博查 Web Search API（单密钥）→ 失败/零结果降级浏览器 | ✅ key 已接入 |
| Tier 1 免密钥 API | 掘金 `api.juejin.cn` · CSDN `so.csdn.net` · arXiv · GitHub REST · HN Algolia | ✅ 实测通 |
| Tier 3 浏览器兜底 | Playwright + 系统 Chrome：360 搜索（`data-mdurl` 直提原链，绕开跳转风控）→ 头条搜索热备（跳转壳已解包） | ✅ 实测通 |

- Tier 3 使用专用持久化 profile（`D:\Develop\agent-search\.chrome-profile`），只存设备 cookie，**不含任何登录态**，与用户个人 Chrome 完全隔离
- 浏览器层默认 headless；头条结果按类名过滤热榜噪音

## Key 管理

- 博查 key 存于同目录 `.bocha-key`（纯文本，已被 .gitignore 忽略），也支持 `BOCHA_API_KEY` 环境变量覆盖
- 该 key 曾在聊天记录中明文出现，且以明文落盘——如在意，在[博查控制台](https://open.bochaai.com/dashboard)轮换后覆盖 `.bocha-key` 即可
- 路由器不会把 key 写进任何输出或记忆

## 质量备注（2026-10-12 实测）

- 博查对部分查询的 summary 字段会返回页面边角料（评论区垃圾），且可能漏掉正主文章；同一查询 360 往往更准
- 对比方式：默认走博查，`--no-bocha` 强制走 360。若长期不如 360，把路由里 general 分支的顺序对调即可（一行）
- 博查的优势在 summary 直出（省 token）和时间过滤，适合和 360 互补而非互替

## 已验证不可用（勿再试）

- Bing：对自动化客户端静默投毒（搜 A 返 B）
- 百度 / 搜狗 / DuckDuckGo：验证码
- Bing Search API：已退役（本机直连不通）
- **Tavily 免密钥模式：不存在**（401，必须注册 key；邮箱免绑卡 1000 次/月是事实，但免密是谣传）
- Wikipedia API / searx.be / jsdelivr / r.jina.ai：宿主网络层不通
- Chrome profile 复制借 cookie：Chrome 155 ABE 应用绑定加密挡住，勿再尝试

## 扩展点

Tavily key（英文+正文提取，邮箱免绑卡 1000 次/月）就位后，在 `search-router.mjs` 加 `searchTavily()` 并在 en_tech 分支调用。注意：**Tavily 没有免密钥模式**（401），必须注册。

## 已知限制

- arXiv 有速率限制（429），连续查询间隔几秒
- GitHub 未认证搜索 API 限 10 次/分钟
- 头条兜底引擎的卡片式结果 URL 可能指向账号页而非文章页（标题和摘要有用）
- 浏览器层每次冷启动约 5-15 秒
- 博查质量见上文「质量备注」，勿当唯一信源
