import { expect, test } from "bun:test";
import { run, past } from "./fixture.ts";
import type { Item } from "../base/types.ts";

// arch.md 第 4 节，模板字符串只做转义。
const okx = `// OKX 行情（节选两样数据）
const BAR = { '1h': ['1H', 36e5], '1d': ['1Dutc', 864e5] };
const chan = (o, p) => o === 'candles' ? { channel: 'candle' + BAR[p.period][0], instId: p.symbol } : { channel: 'books', instId: p.symbol };
return {
  // 过去的：从 from 到 to，全给出来
  async history({ params, from, to }, gw) {
    const [bar, span] = BAR[params.period], out = [];
    for (let after = to + 1; ;) {
      const { data } = await gw.json(\`https://www.okx.com/api/v5/market/history-candles?instId=\${params.symbol}&bar=\${bar}&limit=100&after=\${after}\`);
      for (const k of data) if (+k[0] >= from && k[8] === '1') out.push({ at: +k[0], known: +k[0] + span, v: candle(k) });
      if (data.length < 100 || +data.at(-1)[0] <= from) return out.reverse();
      after = +data.at(-1)[0];
    }
  },
  // 现在的：只告诉内核连哪里、说什么。连接、心跳、重连都是内核的事
  live({ output, params }) {
    const one = JSON.stringify(chan(output, params)), say = op => \`{"op":"\${op}","args":[\${one}]}\`;
    return { url: \`wss://ws.okx.com/ws/v5/\${output === 'candles' ? 'business' : 'public'}\`, join: say('subscribe'), leave: say('unsubscribe'), ping: 'ping' };
  },
  // 收到一条消息：看懂它，翻译成约定的样子。mem 是这条连接自己的一小块记忆，重连就清空
  read(text, mem) {
    if (text === 'pong') return [];
    const m = JSON.parse(text), symbol = m.arg?.instId; if (!m.data) return [];
    if (m.arg.channel.startsWith('candle')) {
      const period = Object.keys(BAR).find(p => 'candle' + BAR[p][0] === m.arg.channel);
      return m.data.map(k => ({ output: 'candles', params: { symbol, period }, at: +k[0], v: candle(k), final: k[8] === '1' }));
    }
    const d = m.data[0], b = mem[symbol] ??= { ask: new Map(), bid: new Map() };
    if (m.action === 'snapshot') { b.ask.clear(); b.bid.clear(); }
    else if (b.seq !== d.prevSeqId) return [{ output: 'book', params: { symbol }, lost: true }];   // 接不上了，请内核重新订阅
    for (const [side, list] of [['ask', d.asks], ['bid', d.bids]]) for (const [p, q] of list) +q ? b[side].set(+p, +q) : b[side].delete(+p);
    b.seq = d.seqId;
    const top = (s, k) => [...s].sort((x, y) => k * (x[0] - y[0])).slice(0, 50);
    return [{ output: 'book', params: { symbol }, at: +d.ts, v: { ask: top(b.ask, 1), bid: top(b.bid, -1) } }];
  },
};
function candle(k) { return { open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }; }`;

const ema = `// EMA：拿 K 线，算出一串数。不联网，也不知道 K 线是哪家的
return {
  calc({ inputs, params }) {
    const n = params.n, alpha = 2 / (n + 1);
    let value = 0;
    return inputs.candles.flatMap((x, i) => {
      if (i < n) { value += x.v.close; if (i + 1 === n) value /= n; }
      else value += alpha * (x.v.close - value);
      return i + 1 < n ? [] : [{at:x.at, v:{value}}];
    });
  },
};`;

test("OKX 翻页、订阅、逐条翻译、重连和 EMA", async () => {
  const params = { symbol: "BTC-USDT", period: "1h" };
  const step = 36e5, after: string[] = [];
  const candle = (i: number) => [String(i*step),"1","200","1",String(i+1),"2","","","1"];
  const source = await run(okx, { http: async r => {
    after.push(new URL(r.url).searchParams.get("after")!);
    const data = after.length === 1 ? Array.from({length:100}, (_,i) => candle(100-i)) : [candle(0)];
    return { status: 200, body: JSON.stringify({data}) };
  } });
  try {
    const live = { output: "candles", params };
    const candles = await source.history({...past, ...live, to:101*step}) as Item[];
    expect(after).toEqual([String(101*step+1),String(step)]);
    expect(candles).toHaveLength(101);
    expect(candles[0]?.v.close).toBe(1);
    expect(await source.live(live)).toMatchObject({ping:"ping",join:'{"op":"subscribe","args":[{"channel":"candle1H","instId":"BTC-USDT"}]}'});
    const book = (seqId:number) => JSON.stringify({
      arg:{channel:"books",instId:params.symbol}, action:seqId===1?"snapshot":"update",
      data:[{ts:"5",asks:[["3","4"]],bids:[],seqId,prevSeqId:seqId-1}],
    });
    const a = {line:"a",epoch:1,now:0,texts:[book(1),"{","pong",book(2)]};
    const rows = await source.read(a);
    expect(rows).toHaveLength(4);
    expect(rows[1]).toMatchObject({error:expect.stringMatching(/第 2 条.*第 \d+ 行/)});
    expect(rows[2]).toEqual([]);
    expect(rows[3]).toMatchObject([{v:{ask:[[3,4]]}}]);
    for (const opts of [{line:"b"},{epoch:2}]) {
      expect(await source.read({...a,...opts,texts:[book(3)]})).toMatchObject([[{lost:true}]]);
    }
    const indicator = await run(ema);
    try {
      const values = await indicator.calc({output:"ema",inputs:{candles},params:{n:14},now:0});
      expect(values).toHaveLength(88);
      expect((values as unknown[])[0]).toEqual({at:13*step,v:{value:7.5}});
      const sample = [1, 2, 3, 8, 4].map((close, at) => ({at, known:at, v:{close}}));
      expect(await indicator.calc({output:"ema",inputs:{candles:sample},params:{n:3},now:5})).toEqual([
        {at:2,v:{value:2}}, {at:3,v:{value:5}}, {at:4,v:{value:4.5}}
      ]);
    } finally { await indicator.close() }
  } finally { await source.close() }
});

test("gw.text 原样交付正文，沿用请求选项和 HTTP 错误处理", async () => {
  const url = "https://market.test/feed";
  const calls: unknown[] = [];
  const box = await run(`return {history(_,gw){return gw.text("${url}",{method:"POST",body:"q"})}}`, {
    async http(ask) {
      calls.push(ask);
      return { status: calls.length === 1 ? 200 : 403, body: "第一行\n第二行 " };
    }
  });
  try {
    expect(await box.history(past)).toBe("第一行\n第二行 ");
    expect(calls).toEqual([{ url, method: "POST", body: "q" }]);
    await expect(box.history(past)).rejects.toThrow("HTTP 403");
  } finally { await box.close() }
});
