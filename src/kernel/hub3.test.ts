import { afterEach, expect, test } from "bun:test";
import type { Feed, Manifest, Span } from "../base/index";
import type { Listener } from "./messages";
import { bars, book, cleanup, end, m, manifest, sink, start, until } from "./hub.fixture";

afterEach(cleanup);
const spec: Manifest = {
  name: "sum", title: "累计", about: "", needs: { x: { kind: "candle@1", before: 3 } },
  gives: { out: { kind: "value@1", unit: "元", params: {}, try: {} } }
};
const sum: Feed = { module: "sum", output: "out", params: {}, from: { x: bars } };
function market(time = end) {
  const env = start();
  env.step(time - end);
  const src = env.install();
  const calls: Span[] = [], sizes: number[] = [];
  let wire: Listener;
  src.follow = (_, on) => {
    wire = on;
    on.up();
    return { stop() {} };
  };
  src.past = async (_, [a,b]) => {
    calls.push([a,b]);
    const items = Array.from({ length: (b-a)/m }, (_,i) => {
      const at = a+i*m;
      return { at, known: at+m, v: { open: 1, close: 1, high: 1, low: 1, volume: 1 } };
    });
    return { items, bad: [] };
  };
  const calc = env.install(spec);
  calc.calc = async (_, { x = [] }) => {
    sizes.push(x.length);
    return x.map(({at,known}, i) => ({ at, known, v: { value: i+1 } }));
  };
  return { ...env, src, calls, sizes, wire: () => wire };
}

test("图订阅 3000 根时只查 2023 年元旦", async () => {
  const time = Date.UTC(2025, 0, 1), day = Date.UTC(2023, 0, 1);
  const { hub, log, step } = start(true);
  step(time - end);
  const a = sink();
  hub.use("图", bars, time - 3000 * m, a);
  await until(() => a.rows.length >= 3000);
  const before = log().length;
  const r = await hub.query("查", bars, [day, day + 1440 * m]);
  expect(r.items.length).toBe(1440);
  const calls = log().slice(before);
  const count = calls.reduce((n, q) => n + (Number(q.get("to")) - Number(q.get("from"))) / m, 0);
  expect([calls.length, count]).toEqual([1, 1440]);
});

test("查询挂起时实时仍到达，状态不闪", async () => {
  const { hub, src, wire } = market();
  const a = sink();
  hub.use("图", bars, end, a);
  await until(() => a.states.at(-1)?.is === "live");
  a.states.length = 0;
  const wait = Promise.withResolvers<void>(), past = src.past;
  src.past = async (...args) => { await wait.promise; return past(...args); };
  const result = hub.query("查", bars, [0,m]);
  wire().items([{ at: end, known: end, v: {}, final: false }]);
  await Bun.sleep(120);
  const live = a.rows.length;
  wait.resolve();
  await result;
  expect(live).toBe(1);
  expect(a.states).toEqual([]);
});

test("累计查询只多取预热，不重放图上的数据", async () => {
  const { hub, calls, sizes } = market();
  const a = sink();
  hub.use("图", sum, 90*m, a);
  await until(() => a.rows.length === 10);
  sizes.length = calls.length = 0;
  const r = await hub.query("查", sum, [10*m,15*m]);
  expect(calls).toEqual([[7*m,15*m]]);
  expect(sizes).toEqual([8]);
  expect(r.items.map(x => x.v.value)).toEqual([4,5,6,7,8]);
  expect(a.rows.length).toBe(10);
});

test("早看的退订后重连只补剩余范围和预热", async () => {
  const { hub, wire, calls, src } = market();
  const a = sink();
  const past = src.past;
  src.past = async () => ({ items: [], bad: ["缺行"] });
  hub.use("晚", sum, 90*m, a);
  const sub = hub.use("早", sum, 50*m, sink());
  await until(() => a.states.at(-1)?.is === "live");
  sub.drop();
  calls.length = 0;
  src.past = past;
  wire().down("断开", end);
  wire().up();
  await until(() => calls.length > 0);
  expect(calls[0]).toEqual([87*m,end]);
});

test("连上后无成交，两秒返回旧数据或空", async () => {
  const { hub } = market();
  const t = Date.now();
  const results = await Promise.race([
    Promise.all([hub.query("一", bars, [end-m,end+1]), hub.query("二", book, [end,end+1])]),
    Bun.sleep(2600).then(() => null)
  ]);
  expect(results).not.toBeNull();
  expect(Date.now()-t).toBeGreaterThanOrEqual(1900);
  expect(results![0].asOf).toBe(end-m);
  expect(results![1]).toMatchObject({ items: [], asOf: null, state: { is: "live", last: null } });
  expect(results![1].state.why).toContain("暂无");
});

test("新订阅更早的计算数据，已有订阅保持实时", async () => {
  const { hub } = market();
  const a = sink(), b = sink();
  hub.use("一", sum, 90*m, a);
  await until(() => a.rows.length === 10);
  a.states.length = 0;
  hub.use("二", sum, 80*m, b);
  await until(() => b.rows.length === 20);
  expect(a.states.some(s => s.is === "filling")).toBeFalse();
});

test("换版单槽失败不挡其他槽", async () => {
  const { hub, install } = market();
  hub.use("一", bars, end, sink());
  hub.use("二", book, end, sink());
  const next = install();
  let count = 0;
  next.follow = () => {
    if (!count++) throw Error("订阅失败");
    return { stop() {} };
  };
  hub.changed("fake");
  expect(count).toBe(2);
});

test("一直收从开启时算，不沿用已退出的早期订阅", async () => {
  const { hub, wire, src, calls, step } = market();
  const past = src.past;
  src.past = async () => ({ items: [], bad: ["缺行"] });
  const a = sink();
  const sub = hub.use("图", bars, 0, a);
  await until(() => a.states.at(-1)?.is === "live");
  hub.always(bars, true);
  sub.drop();
  step(m);
  src.past = past;
  wire().down("断开", end);
  wire().up();
  await until(() => calls.length > 0);
  expect(calls[0]).toEqual([end, end + m]);
});

test("已连接但图仍在补，当前查询也只等两秒", async () => {
  const { hub, src } = market();
  const wait = Promise.withResolvers<void>(), past = src.past;
  src.past = async (...args) => { await wait.promise; return past(...args); };
  hub.use("图", bars, 0, sink());
  const result = hub.query("查", bars, [end - m, end + 1]);
  const ready = await Promise.race([result, Bun.sleep(2500).then(() => null)]);
  wait.resolve();
  expect(ready).not.toBeNull();
  expect(ready?.asOf).toBeNull();
});

for (const feed of [bars, sum]) test(feed.module + " 一页只取五千格，下一页重新预热", async () => {
  const { hub, calls, sizes } = market(6000*m);
  const first = await hub.query("查", feed, [3*m, 5010*m]);
  expect(first.items.length).toBe(5000);
  expect(first.next).toBe(5003*m);
  expect(first.covers).toEqual([[3*m, 5003*m]]);
  expect(first.asOf).toBe(5002*m);
  expect(calls.at(-1)?.[1]).toBe(5003*m);
  const second = await hub.query("查", feed, [first.next!, 5010*m]);
  expect(second.items.length).toBe(7);
  expect(second.next).toBeNull();
  expect(second.covers).toEqual([[5003*m, 5010*m]]);
  if (feed === sum) {
    expect(sizes).toEqual([5003, 10]);
    expect(second.items[0]?.v.value).toBe(4);
  }
});

test("无周期分页按身份取早段，同毫秒整组留到下一页", async () => {
  const { hub, store } = market();
  const feed = { ...book, output: "trades" };
  const xs = Array.from({ length: 5003 }, (_, i) => {
    const at = Math.min(i, 4999);
    return { at, known: at, id: String(i), v: { price: 1, size: 1, side: "buy" } };
  });
  store.add(feed, 1, xs);
  store.cover(feed, 1, [0, 5000]);
  const first = await hub.query("查", feed, [0, 5000]);
  expect(first.items.length).toBe(4999);
  expect(first.asOf).toBe(4998);
  expect(first.covers).toEqual([[0, 4999]]);
  expect(first.next).toBe(4999);
  const last = await hub.query("查", feed, [first.next!, 5000]);
  expect(last.items).toEqual(xs.slice(4999));
  expect(last.next).toBeNull();
});

test("单毫秒超过五千条，明确报错且不返回重复游标", async () => {
  const { hub, store } = market();
  const feed = { ...book, output: "trades" };
  store.add(feed, 1, Array.from({ length: 5001 }, (_, i) => ({at: 0, known: 0, id: String(i), v: {}})));
  await expect(hub.query("查", feed, [0, 1])).rejects.toThrow(/同一毫秒/);
});

test("无周期冷查询分段补，落盘覆盖不越过本页", async () => {
  const { hub, install, store } = market();
  const feed = { ...book, output: "events" };
  const src = install({ ...manifest, gives: { events: { kind: "funding@1", params: {symbol:"text"} } } });
  const calls: Span[] = [];
  src.past = async (_, [a,b]) => {
    calls.push([a,b]);
    return { items: Array.from({length: b-a}, (_,i) =>
      ({at: a+i, known: a+i, v:{rate: 1, hours: 1}})), bad: [] };
  };
  const r = await hub.query("查", feed, [0, 20000]);
  expect(r.next).toBe(5000);
  expect(r.items.length).toBe(5000);
  expect(store.covers(feed)).toEqual([[0,5000]]);
  expect(calls.at(-1)?.[1]).toBeLessThanOrEqual(5001);
});

test("无周期补缺后计算也按新边界分页", async () => {
  const { hub, install, store } = market();
  const feed = { ...book, output: "events" };
  const src = install({ ...manifest, gives: { events: { kind: "funding@1", params: {symbol:"text"} } } });
  const rows = (a: number, b: number) => Array.from({length: b-a}, (_,i) =>
    ({at: a+i, known: a+i, v:{rate: 1, hours: 1}}));
  store.add(feed, 1, rows(100,5100));
  store.cover(feed, 1, [100,5100]);
  src.past = async (_, [a,b]) => ({ items: rows(a,b), bad: [] });
  const calc = install({...spec, needs:{x:{kind:"funding@1"}}});
  let size = 0;
  calc.calc = async (_, {x = []}) => { size = x.length; return x; };
  const r = await hub.query("查", {...sum, from:{x:feed}}, [0,5100]);
  expect(size).toBe(5000);
  expect(r.next).toBe(5000);
  expect(r.covers).toEqual([[0,5000]]);
});
