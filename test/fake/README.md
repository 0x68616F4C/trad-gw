# 本机模拟行情

从 `test/fake/index.ts` 引入 `openFake`。用 `manifest.json` 和 `module.js` 加载取数模块。后者是函数体，按文本读取。另一个模块用 `calc.json` 和 `calc.js`，输入名为 `book`。

```ts
const fake = openFake({ seed: 42, every: 100 });
const net = openNet({ dial: () => fake.origin });
const gate = { module: "fake", goes: manifest.goes, allowed: new Set(["market.test"]) };
try {
  // 把 r => net.http(gate, r) 传给沙箱。
  // 上层仍然检查清单和批准，只有实际拨号走本机。
} finally {
  net.close();
  await fake.close();
}
```

- `every` 是推送间隔毫秒数。订阅成功立即发首条，传 0 后续只用 `tick()` 推进。可传 `now: () => time` 控制行情时间，跨周期时先发上一根收盘再发当前一根。
- `speed(ms)` 改推送间隔，`delay(ms)` 延缓 HTTP 和握手。用 0 取消延缓。
- `disconnect()` 断开全部客户。用 `silent()` 停止行情和文字心跳回应，`silent(false)` 恢复。
- `skip("book")` 漏下一次盘口更新，序号照走。也支持 `candles` 和 `trades`。
- `garbage()`、`half()`、`huge()`、`send(text)` 对所有连接发一次消息。
- `reply(429, "1")`、`reply(418, "1")`、`reply(302, location)`、`reply(503)`、`reply(200)` 分别排入一次响应。200 专门产生 11 MiB 正文。握手也消耗此队列。
- `requests` 记录请求和握手，`opens` 为累计接通次数，`connected` 为当前连接数，`symbols` 列出订阅中的品种，`pings` 统计文字心跳。

历史走 `/bars?symbol=A&period=1h&from=0&to=3600000`，按开盘时间左闭右开，最多一万根。模块只取截至 now 已走完的 K 线。实时走 `/feed`，发送 `["+", "book", "A", "1h"]` 订阅，减号退订。消息前三项是产出名、品种、时间。盘口后两项是序号和档位，1 表示整张，后续只传变化。详见 `module.js`。
