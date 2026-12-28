const spans = { "1m": 60000, "1h": 3600000, "1d": 86400000 };
function candle(row, known) {
  if (!Array.isArray(row) || row.length !== 6 || !row.every(Number.isFinite)) return null;
  const [at, open, high, low, close, volume] = row;
  return { at, known, v: { open, high, low, close, volume } };
}
return {
  async history({ output, params, from, to, now }, gw) {
    if (output !== "candles") return [];
    const { symbol, period } = params, span = spans[period], items = [];
    const end = Math.min(to, Math.floor(now / span) * span);
    for (let start = from; start < end; start += 10000 * span) {
      const stop = Math.min(start + 10000 * span, end);
      const rows = await gw.json(`https://market.test/bars?symbol=${encodeURIComponent(symbol)}&period=${period}&from=${start}&to=${stop}`);
      if (!Array.isArray(rows)) throw Error("请检查历史接口，预期返回 K 线数组");
      for (const row of rows) {
        const item = candle(row, row?.[0] + span);
        if (item && item.at >= start && item.at < stop) items.push(item);
      }
    }
    return items;
  },
  live({ output, params }) {
    const say = op => JSON.stringify([op, output, params.symbol, params.period ?? "1h"]);
    return { url: "wss://market.test/feed", join: say("+"), leave: say("-"), ping: "ping" };
  },
  read(text, mem) {
    if (text === "pong") return [];
    let msg;
    try { msg = JSON.parse(text) } catch { return [] }
    if (!Array.isArray(msg)) return [];
    const [output, symbol, at, key, data, extra, side] = msg;
    if (typeof symbol !== "string" || !Number.isSafeInteger(at)) return [];
    const params = { symbol };
    if (output === "candles") {
      if (!Object.hasOwn(spans, key) || typeof extra !== "boolean") return [];
      const item = candle(data, at);
      return item ? [{ output, params: { symbol, period: key }, ...item, final: extra }] : [];
    }
    if (output === "trades") {
      if (typeof key !== "string" || !Number.isFinite(data) || !Number.isFinite(extra) ||
          !["buy","sell"].includes(side)) return [];
      return [{ output, params, id: key, at, known: at, v: { price: data, size: extra, side } }];
    }
    if (output !== "book" || !Number.isSafeInteger(key) || !Array.isArray(data) ||
        !data.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite))) return [];
    const books = mem.books ??= new Map();
    if (key === 1) books.set(symbol, { seq: 0, levels: new Map() });
    const book = books.get(symbol);
    if (!book || key !== book.seq + 1) return [{ output, params, lost: true }];
    book.seq = key;
    // 模拟盘以 100 为分界，变化只传发生改变的档位。
    for (const [p, q] of data) q ? book.levels.set(p,q) : book.levels.delete(p);
    const levels = [...book.levels].sort((a,b) => a[0]-b[0]);
    const ask = levels.filter(([p]) => p > 100), bid = levels.filter(([p]) => p < 100).reverse();
    return [{ output, params, at, known: at, v: { ask, bid } }];
  }
};
