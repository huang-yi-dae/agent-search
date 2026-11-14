# 实现笔记：app.mjs 依赖接口

非需求文档，仅记录实现中敲定的接口形状，便于跨切片保持一致。

## alipay

```
precreate({ outTradeNo, serviceId, goodsName, amount, payBefore, currency }) -> Promise<{ amtPrePayId }>
verify({ tradeNo, paymentProof, clientSession }) -> Promise<{ active, amount, outTradeNo, tradeNo, resourceId }>
```

错误：网关不可用时 reject，错误对象带 `code: 'GATEWAY_UNAVAILABLE'`（映射到 503）。

## orders

```
findPendingByFingerprint(fingerprint, nowMs) -> Order | null   // 未过期、status='PENDING'；无凭证路径用
findByFingerprint(fingerprint) -> Order | null                  // 不限状态/过期，取同指纹里 createdAt 最大的一笔；凭证重放路径用
create({ outTradeNo, fingerprint, amount, amtPrePayId, expiresAt, createdAt }) -> Order
findByOutTradeNo(outTradeNo) -> Order | null
attachTradeNo(outTradeNo, tradeNo) -> void                      // verify 成功后记录
claimForFulfilling(outTradeNo, nowMs) -> boolean                 // 原子 UPDATE ... WHERE status='PENDING' AND expires_at > nowMs，返回是否抢占成功
markFulfilled(outTradeNo) -> void
markRefundDue(outTradeNo) -> void
```

关键澄清（设计文档 §6.4 没写死）：有凭证时按**指纹**查本地订单，不是按凭证里的 `trade_no`（那是支付宝交易号，只用于传给 verify 和之后的一致性核对）。这保证了"拿 A 查询的凭证请求 B 查询"会因为指纹不同、`findByFingerprint` 找到的是 B 自己的（可能不存在或不同的）订单而返回 402，而不会误用 A 的订单。

`Order` 字段：`outTradeNo, fingerprint, amount, amtPrePayId, tradeNo, status, expiresAt, createdAt`。

## pricing

```
getPrice(domain) -> string   // 两位小数，domain 非法时抛错（由 app.mjs 校验层先挡掉，不应到达这里）
```

## clock

```
now() -> number  // ms
```

## ratelimit

```
check(ip) -> boolean  // true = 放行
```

## fingerprint

`sha256(method + '\n' + path + '\n' + normalizedQuery)`，normalizedQuery 固定键顺序 `domain,limit,q`，缺省补全（domain=general, limit=6）。
