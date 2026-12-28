import { openNet } from "./index.ts";

const T = [
  ["okx", "wss://ws.okx.com/ws/v5/business", '{"op":"subscribe","args":[{"channel":"candle1H","instId":"BTC-USDT"}]}', "ping"],
  ["binance", "wss://data-stream.binance.vision/ws", '{"method":"SUBSCRIBE","params":["btcusdt@kline_1h"],"id":1}', ""],
  ["hyperliquid", "wss://api.hyperliquid.xyz/ws", '{"method":"subscribe","subscription":{"type":"candle","coin":"BTC","interval":"1h"}}', '{"method":"ping"}'],
] as const;

function candle(site: string, text: string) {
  if (!text.startsWith("{")) return false;
  const m: unknown = JSON.parse(text);
  if (!m || typeof m !== "object") return false;
  if (site === "binance") return "e" in m && m.e === "kline" && "k" in m && !!m.k &&
    typeof m.k === "object" && "i" in m.k && m.k.i === "1h";
  if (!("data" in m)) return false;
  if (site === "okx") return "arg" in m && !!m.arg && typeof m.arg === "object" &&
    "channel" in m.arg && m.arg.channel === "candle1H" && Array.isArray(m.data) && Array.isArray(m.data[0]);
  return "channel" in m && m.channel === "candle" && !!m.data && typeof m.data === "object" &&
    "i" in m.data && m.data.i === "1h";
}

if (Bun.env.GW_LIVE === "1") {
  const net = openNet();
  try {
    await Promise.all(T.map(async ([module, url, join, ping]) => {
      const host = new URL(url).hostname;
      let count = 0;
      const sub = net.join({ module, allowed: new Set([host]), goes: { http: [], socket: [host] } }, { url, join, ping }, {
        up(_, epoch) { console.log(module, "接通", epoch) },
        down(_, why) { console.warn(module, why) },
        text(_, epoch, text) { if (candle(module, text)) count++ }
      });
      await Bun.sleep(20000);
      sub.leave();
      console.log(module, "1 小时 K 线消息数", count);
      if (!count) process.exitCode = 1;
    }));
  } finally { net.close() }
}
