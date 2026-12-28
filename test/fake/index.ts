import type { ServerWebSocket } from "bun";

type Topic = { output: string; symbol: string; period: string; seq: number; skip: boolean; last?: number };
type Client = ServerWebSocket<Map<string, Topic>>;
const periods = new Map([["1m", 60000], ["1h", 3600000], ["1d", 86400000]]);

export function openFake({ seed = 1, every = 100, now = Date.now } = {}) {
  const clients = new Set<Client>();
  const requests: { at: number; url: string; method: string }[] = [];
  const replies: { status: number; value: string }[] = [];
  const waits = new Set<() => void>();
  let quiet = false, opens = 0, pings = 0, lag = 0, trade = 0;

  // 按时间定位随机序列，让分段补取和整段取的结果相同。
  function bar(symbol: string, at: number, span: number) {
    let n = seed ^ (at / span);
    for (const c of symbol) n = Math.imul(n, 31) + c.charCodeAt(0);
    n = Math.imul(n ^ n >>> 16, 0x45d9f3b) >>> 0;
    const open = 100 + n % 100, close = open + (n >>> 8) % 11 - 5;
    return [at, open, Math.max(open,close)+1, Math.min(open,close)-1, close, 1+n%500];
  }
  function history(url: URL) {
    const q = url.searchParams, symbol = q.get("symbol") ?? "A";
    const span = periods.get(q.get("period") ?? "1h");
    const from = Number(q.get("from")), to = Number(q.get("to"));
    if (!span || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to - from > span * 10000)
      return new Response("请用毫秒起止时间和支持的周期，每次最多一万根", { status: 400 });
    const rows = [];
    for (let at = Math.ceil(from/span)*span; at < to; at += span) rows.push(bar(symbol, at, span));
    return Response.json(rows);
  }
  function push(ws: Client, topic: Topic) {
    const { output, symbol, period } = topic;
    const at = now(), seq = ++topic.seq;
    if (topic.skip) { topic.skip = false; return }
    if (output === "book") {
      const levels = seq === 1 ? [[101,1],[102,2],[99,1],[98,2]] : [[seq % 2 ? 101 : 99, seq]];
      ws.send(JSON.stringify([output,symbol,at,seq,levels]));
    } else if (output === "candles") {
      const span = periods.get(period)!;
      const start = Math.floor(at/span)*span;
      if (topic.last !== undefined && topic.last < start)
        ws.send(JSON.stringify([output,symbol,start,period,bar(symbol,topic.last,span),true]));
      topic.last = start;
      const row = bar(symbol,start,span);
      row[5] = Math.max(1, Math.floor(row[5]! * (at-start)/span));
      ws.send(JSON.stringify([output,symbol,at,period,row,false]));
    } else {
      ws.send(JSON.stringify([output,symbol,at,String(++trade),100+seq%2,seq%10+1,seq%2 ? "buy":"sell"]));
    }
  }
  function tick() {
    if (!quiet) for (const ws of clients) for (const topic of ws.data.values()) push(ws,topic);
  }
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(req, server) {
      requests.push({ at: Date.now(), url: req.url, method: req.method });
      const reply = replies.shift();
      // 模拟慢响应时让网关决定何时超时，避免服务端默认 10 秒先断开。
      if (lag) server.timeout(req,0);
      if (lag) await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); waits.delete(finish); resolve() };
        const timer = setTimeout(finish, lag);
        waits.add(finish);
      });
      if (reply) {
        const {status, value} = reply;
        if (status === 302) return new Response(null, {status, headers:{ Location: value }});
        if (status === 200) return new Response("x".repeat(11*1024**2));
        return new Response("请稍后重试", {status, headers:{"Retry-After":value}});
      }
      if (server.upgrade(req,{data:new Map()})) return;
      return history(new URL(req.url));
    },
    websocket: {
      data: {} as Map<string, Topic>,
      open(ws) { opens++; clients.add(ws) },
      close(ws) { clients.delete(ws) },
      message(ws, text) {
        if (text === "ping") { pings++; if (!quiet) ws.send("pong"); return }
        if (typeof text !== "string") return;
        let m: unknown;
        try { m = JSON.parse(text) } catch { return }
        if (!Array.isArray(m) || !m.every(x => typeof x === "string")) return;
        const [op,output,symbol,period = "1h"] = m;
        if (!output || !["candles","book","trades"].includes(output) || !symbol || !periods.has(period)) return;
        const key = JSON.stringify([output,symbol,period]);
        if (op === "-") ws.data.delete(key);
        if (op === "+") {
          const topic = { output,symbol,period,seq:0,skip:false };
          ws.data.set(key,topic);
          if (!quiet) push(ws,topic);
        }
      }
    }
  });
  let timer = every > 0 ? setInterval(tick,every) : undefined;
  function send(text: string | Uint8Array) {
    for (const ws of clients) ws.send(text);
  }
  return {
    origin: server.url.origin, requests, tick, send,
    get opens() { return opens },
    get pings() { return pings },
    get connected() { return clients.size },
    get symbols() { return [...clients].flatMap(ws => [...ws.data.values()].map(t => t.symbol)) },
    disconnect() { for (const ws of clients) ws.terminate() },
    silent(value = true) { quiet = value },
    skip(output = "book") {
      for (const ws of clients) for (const topic of ws.data.values()) if (topic.output === output) topic.skip = true;
    },
    speed(ms: number) {
      clearInterval(timer);
      timer = ms > 0 ? setInterval(tick,ms) : undefined;
    },
    delay(ms: number) { lag = ms },
    garbage() { send("???") },
    half() { send('["book",') },
    huge() { send("x".repeat(5*1024**2)) },
    reply(status: 429 | 418 | 302 | 503 | 200, value = "1") { replies.push({status,value}) },
    close() {
      clearInterval(timer);
      for (const finish of waits) finish();
      return server.stop(true);
    }
  };
}
