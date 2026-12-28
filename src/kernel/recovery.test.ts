import { afterEach, test, expect } from "bun:test";
import { retryable } from "./history";
import * as sources from "./source";
import { cleanup, bars, code, end, m, manifest, sink, start, until } from "./hub.fixture";

afterEach(cleanup);

test("供需实现每个文件最多 300 行", async () => {
  for (const name of ["hub", "slot", "external", "derived", "source", "issues", "messages", "history"]) {
    const text = await Bun.file(import.meta.dir + "/" + name + ".ts").text();
    expect(text.trimEnd().split("\n").length).toBeLessThanOrEqual(300);
  }
});

test("历史请求失败后实时仍交付，5、10、20、40、60、60 秒重试", async () => {
  const { hub, fake, log, step, store } = start(true);
  const a = sink();
  hub.use("x", bars, end, a);
  await until(() => a.rows.length === 1);
  fake.reply(503);
  const b = sink();
  hub.use("y", bars, 90 * m, b);
  let clock = end;
  for (const delay of [5, 10, 20, 40, 60, 60]) {
    await until(() => a.states.at(-1)?.is === "error");
    const deadline = clock + delay * 1000;
    expect(a.states.at(-1)?.retryAt).toBe(deadline);
    const count = log().length;
    step(delay * 1000 - 1);
    fake.tick();
    await until(() => a.rows.at(-1)?.known === deadline - 1);
    expect(log()).toHaveLength(count);
    if (count < 6) fake.reply(503);
    clock = deadline;
    step(1);
    await until(() => log().length > count);
    await until(() => a.states.at(-1)?.retryAt !== clock);
  }
  await until(() => a.states.at(-1)?.is === "live");
  expect(store.gaps(bars, [90 * m, end])).toEqual([]);
});

test("模块缺 history 不安排重试，也不能靠新一根行情触发重试", async () => {
  const { hub, install, fake, step } = start(true);
  install(manifest, code.replace("async history", "async missing"));
  const a = sink();
  hub.use("x", bars, 90 * m, a);
  await until(() => a.states.at(-1)?.is === "error");
  expect(a.states.at(-1)?.retryAt).toBeUndefined();
  step(3 * m);
  fake.tick();
  await until(() => a.rows.some((r) => r.at === 103 * m));
  expect(a.states.filter((s) => s.is === "error")).toHaveLength(1);
});

test("历史复查独立空段，区分空白、延迟、首次漏行和坏行", async () => {
  const { hub, log, install } = start(true);
  install(
    manifest,
    code.replace(
      "return items;",
      `
    return items.filter(x => ![90,91,94,98,99].includes(x.at/60000) &&
      (x.at!==96*60000 || from===x.at));
  `
    )
  );
  const r = await hub.query("x", bars, [90 * m, end]);
  expect(log().map((q) => [Number(q.get("from")) / m, Number(q.get("to")) / m])).toEqual([
    [90, 100],
    [90, 92],
    [94, 95],
    [96, 97],
    [98, 100]
  ]);
  expect(r.items.map((x) => x.at / m)).toEqual([92, 93, 95, 96, 97]);
  expect(r.covers).toEqual([[90 * m, 98 * m]]);
});

test("检查层能独立调用缺格复查，排除未收盘的格子", async () => {
  const { install, log } = start(true);
  const src = install(manifest, code.replace("return items;", "return items.filter(x=>x.at!==90*60000);"));
  expect(sources).toHaveProperty("confirmPast");
  const result = await sources.confirmPast(src, bars, [90 * m, end + 1], end);
  expect(result.empty).toEqual([[90 * m, 91 * m]]);
  expect(log()).toHaveLength(2);
});

test("没有实时需求的历史查询只补缺口，命中缓存不加载代码", async () => {
  const { hub, store, fake, log, install } = start(true);
  store.cover(bars, 1, [90 * m, 92 * m]);
  const r = await hub.query("x", bars, [90 * m, 95 * m]);
  expect(fake.opens).toBe(0);
  expect(log()).toHaveLength(1);
  expect(log()[0]!.get("from")).toBe(String(92 * m));
  expect(r.items).toHaveLength(3);
  install(manifest, "throw Error('不应该启动')");
  hub.changed("fake");
  expect((await hub.query("y", bars, [90 * m, 95 * m])).items).toEqual(r.items);
  expect(fake.requests).toHaveLength(1);
  expect(hub.list()).toHaveLength(0);
});

test("同一时刻成交与数据库按 UTF-8 字节同序", async () => {
  const { hub, fake, store, step } = start(true);
  const feed = { module: "fake", output: "trades", params: { symbol: "Z" } };
  const a = sink();
  hub.use("x", feed, end, a);
  await until(() => a.rows.length === 1);
  step(1);
  for (const id of ["z", "A", "Z", "a", "_", "😀", "\ue000"])
    fake.send(JSON.stringify(["trades", "Z", end + 1, id, 100, 1, "buy"]));
  await until(() => a.rows.length === 8);
  expect(a.rows.slice(1)).toEqual(store.read(feed, [end + 1, end + 2]));
});

test("同份同因一分钟只记一次，带总条数，不同原因分开", async () => {
  const { hub, install, fake, store, step } = start(true);
  install(
    manifest,
    code.replace(
      "let msg;",
      "if(text==='???') return [{output:'candles',params:{symbol:'A',period:'1m'},at:0,v:{}}];let msg;"
    )
  );
  const a = sink();
  hub.use("a", bars, end, a);
  await until(() => a.rows.length === 1);
  for (let i = 0; i < 20; i++) fake.garbage();
  step(1);
  fake.tick();
  await until(() => a.rows.at(-1)?.known === end + 1);
  expect(store.events().length).toBeLessThanOrEqual(1);
  step(m);
  await until(() => store.events().length === 1);
  expect(store.events()[0]!.action).toContain("20 条");
});

for (const cumulative of [false, true])
  test(cumulative ? "累加值明显偏离须重放" : "EMA 预热后的微小误差不触发整段重算", async () => {
    const { hub, install, fake, step } = start(true);
    const src = install(
      {
        name: "indicator",
        title: "计算",
        about: "计算",
        needs: { x: { kind: "candle@1", before: 250 } },
        gives: { out: { kind: "value@1", params: {} } }
      },
      cumulative
        ? "return {calc({inputs:{x}}){let sum=0;return x.map(p=>({at:p.at,v:{value:sum+=p.v.volume}}))}}"
        : `return {calc({inputs:{x}}){
            let value=x[0]?.v.close;
            return x.flatMap((p,i)=>{
              value+=(p.v.close-value)*2/28;
              return i<26?[]:[{at:p.at,v:{value}}];
            });
          }}`
    );
    const lengths: number[] = [];
    const calc = src.calc;
    src.calc = (feed, inputs) => {
      lengths.push(inputs.x!.length);
      return calc(feed, inputs);
    };
    const a = sink();
    hub.use("x", { module: "indicator", output: "out", params: {}, from: { x: bars } }, end - 3000 * m, a);
    await until(() => a.rows.length === 3001);
    lengths.length = 0;
    step(1000);
    fake.tick();
    await until(() => a.rows.at(-1)?.known === end + 1000);
    expect(lengths.at(-1)).toBe(cumulative ? 3251 : 252);
  });

test("共享连接只给对应的品种计坏行，不同原因和窗口分开", async () => {
  const { hub, fake, step, store, install } = start(true);
  const module = code.replace(
    "let msg;",
    `
    if(text==="???") return [
      {output:"candles",params:{symbol:"A",period:"1m"},at:0,v:{}},
      {output:"candles",params:{symbol:"A",period:"1m"},at:1,v:{}}
    ];
    let msg;
  `
  );
  install(manifest, module);
  const a = sink(),
    b = sink();
  hub.use("a", bars, end, a);
  hub.use("b", { ...bars, params: { ...bars.params, symbol: "B" } }, end, b);
  await until(() => a.rows.length === 1 && b.rows.length === 1);
  fake.garbage();
  fake.garbage();
  step(1);
  fake.tick();
  await until(() => a.rows.at(-1)?.known === end + 1);
  step(m);
  await Bun.sleep(120);
  expect(store.events()).toHaveLength(2);
  expect(store.events().every((e) => e.action.includes("2 条") && e.who.includes('"A"'))).toBeTrue();
  fake.garbage();
  await Bun.sleep(40);
  step(m);
  await until(() => store.events().length >= 4);
  expect(store.events()).toHaveLength(4);
});

test("并行查两个分开的过去区间，不补中间未请求的部分", async () => {
  const { hub, log, fake } = start(true);
  await Promise.all([hub.query("x", bars, [10 * m, 20 * m]), hub.query("y", bars, [50 * m, 55 * m])]);
  expect(log().map((q) => [Number(q.get("from")) / m, Number(q.get("to")) / m])).toEqual([
    [10, 20],
    [50, 55]
  ]);
  expect(fake.opens).toBe(0);
});
test("清单没有授权历史路径时不重试", async () => {
  const { hub, install, step, log } = start(true);
  install({ ...manifest, goes: { http: [], socket: ["market.test"] } });
  const a = sink();
  hub.use("x", bars, 90 * m, a);
  await until(() => a.states.at(-1)?.is === "error");
  expect(a.states.at(-1)!.retryAt).toBeUndefined();
  step(60000);
  await Bun.sleep(100);
  expect(log().length).toBe(0);
});

test("单独补问才遇到坏行，不能把它当作空白", async () => {
  const { hub, install, log } = start(true);
  install(
    manifest,
    code.replace(
      "return items;",
      `
    if(items.length===1) items[0].v.volume=null;
    else items.splice(1,1);
    return items;
  `
    )
  );
  const r = await hub.query("x", bars, [90 * m, 95 * m]);
  expect(log()).toHaveLength(2);
  expect(r.covers).toEqual([
    [90 * m, 91 * m],
    [92 * m, 95 * m]
  ]);
});

test("补历史时连接被远端关闭也要重试", async () => {
  expect(retryable(Error("HTTP The socket connection was closed unexpectedly，请检查请求"))).toBeTrue();
  expect(retryable(Error("HTTP 403，请检查请求"))).toBeFalse();
});

test("最近一批只在接通和重连时取，左翻、查询和空批都不填平缺口", async () => {
  const { install, hub, store, step } = start();
  const feed = { module: "fake", output: "trades", params: { symbol: "Z" } };
  const spec = structuredClone(manifest);
  spec.gives.trades!.past = "recent";
  const src = install(spec);
  let on!: Parameters<sources.Source["follow"]>[1];
  src.follow = (_, listener) => { on = listener; return { stop() {} } };
  const calls: number[][] = [];
  let times = [end - 5, end - 20], failures = 0;
  src.past = async (_, span) => {
    calls.push(span);
    if (failures > 0) { failures--; throw Error("HTTP 429"); }
    const items = times.map(at => ({ at, known: at, id: String(at), v: { price: 1, size: 1, side: "buy" } }));
    return { items, bad: [] };
  };
  const sub = hub.use("图", feed, end - 50, sink());
  on.up();
  await until(() => hub.list()[0]?.state.is === "live");
  expect(store.covers(feed)).toEqual([[end - 20, end]]);
  sub.more(0);
  expect((await hub.query("查", feed, [0, end])).covers).toEqual([[end - 20, end]]);
  expect(calls).toEqual([[end - 50, end]]);
  for (const batch of [[end + 40], [], [end + 40, end + 120]]) {
    on.down("断线", end);
    step(50);
    times = batch;
    on.up();
    await until(() => hub.list()[0]?.state.is === "live");
    if (!batch.length) expect(store.covers(feed)).toEqual([[end - 20, end], [end + 40, end + 50]]);
  }
  expect(calls.slice(1)).toEqual([[end - 5, end + 50], [end + 40, end + 100], [end + 40, end + 150]]);
  expect(store.covers(feed)).toEqual([[end - 20, end], [end + 40, end + 150]]);

  on.down("断线", end);
  step(50);
  failures = 2;
  on.up();
  for (const [at, delay] of [[200, 5000], [5200, 10000]] as const) {
    await until(() => hub.list()[0]?.state.is === "error" && calls.at(-1)?.[1] === end + at);
    expect(hub.list()[0]?.state.retryAt).toBe(end + at + delay);
    step(delay - 1);
    const time = end + at + delay - 1;
    on.items([{ at: time, known: time, id: String(time), v: { price: 1, size: 1, side: "buy" } }]);
    expect(hub.list()[0]?.state.last).toBe(time);
    step(1);
  }
  times = [end + 120, end + 180];
  await until(() => hub.list()[0]?.state.is === "live");
  expect(calls.slice(4)).toEqual([200, 5200, 15200].map(t => [end + 120, end + t]));
  expect(store.gaps(feed, [end + 120, end + 15200])).toEqual([]);
});

test("同一份坏行每条原因不同也不能逐条写事件",async()=>{
  const {issues}=await import("./issues");
  const {store}=start();
  const queue=issues(store,()=>end,()=>{});
  for(let i=0;i<1000;i++)queue.add("行情","异常字段"+i);
  queue.flush(true);
  const events=store.events();
  expect(events.length).toBeLessThan(100);
  expect(events.reduce((n,e)=>n+Number(e.action.match(/内 (\d+) 条/)?.[1]),0)).toBe(1000);
});
