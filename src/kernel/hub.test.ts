import { afterEach, test, expect, spyOn } from "bun:test";
import { cleanup, start, bars, book, code, manifest, m, end, sink, until } from "./hub.fixture";

afterEach(cleanup);

test("三人共享，早段单独补，最后退订满 30 秒停止", async () => {
  const { hub, fake, store, step, log } = start(true);
  const a = sink(),
    b = sink(),
    c = sink();
  const x = hub.use("1", bars, end - 5 * m, a),
    y = hub.use("2", bars, end - 5 * m, b);
  await until(() => a.rows.length >= 6 && b.rows.length >= 6);
  const z = hub.use("3", bars, end - 5 * m, c);
  await until(() => c.rows.length >= 6);
  expect(c.rows.map((r) => r.at)).toEqual([95, 96, 97, 98, 99, 100].map((i) => i * m));
  expect(log().length).toBe(1);
  expect(fake.symbols).toEqual(["A"]);
  expect(fake.requests[0]!.url).toEndWith("/feed");
  x.drop();
  y.drop();
  z.more(end - 9 * m);
  await until(() => store.covers(bars)[0]?.[0] === end - 9 * m);
  expect(log()[1]!.get("to")).toBe(String(end - 5 * m));
  expect(log().length).toBe(2);
  step(100);
  fake.tick();
  await until(() => c.rows.some((r) => r.known === end + 100));
  z.drop();
  step(29999);
  await Bun.sleep(60);
  expect(hub.list().length).toBe(1);
  step(1);
  await until(() => hub.list().length === 0 && fake.connected === 0);
  const n = fake.requests.length;
  step(m);
  await Bun.sleep(150);
  expect(fake.requests.length).toBe(n);
});
test("并发查询同一段只取一次", async () => {
  const { hub, log } = start();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => hub.query(String(i), bars, [0, end])));
  expect(results.every((r) => r.items.length === 100)).toBeTrue();
  expect(log().length).toBe(1);
  expect(results[0]!.covers).toEqual([[0, end]]);
  await hub.query("a", bars, [0, end]);
  expect(log().length).toBe(1);
});
test("断线恢复只补缺口，盘口的空白不能补", async () => {
  const { hub, fake, step, store } = start();
  const a = sink(),
    b = sink();
  hub.use("a", bars, 90 * m, a);
  hub.use("b", book, 90 * m, b);
  await until(() => a.rows.length === 11 && b.rows.length === 1);
  fake.disconnect();
  await until(() => a.states.at(-1)?.is === "down");
  expect(a.states.at(-1)!.last).toBe(end);
  expect(b.states.at(-1)!.is).toBe("down");
  step(3 * m);
  await until(() => store.covers(bars)[0]?.[1] === 103 * m && b.rows.length === 2);
  expect(store.read(bars, [90 * m, 103 * m]).length).toBe(13);
  expect(store.covers(book)).toEqual([]);
  expect(store.read(book, [0, 104 * m])).toEqual([]);
  fake.skip();
  fake.tick();
  fake.tick();
  await until(() => b.states.filter((s) => s.is === "down").length >= 2);
  await until(() => b.states.at(-1)?.is === "live");
});

test("先扣实时再放行；跨收盘时去重，漏掉周期要补", async () => {
  const { hub, fake, step, store, log } = start(true);
  const a = sink();
  fake.delay(80);
  hub.use("a", bars, 95 * m, a);
  await until(() => log().length === 1);
  step(m);
  fake.tick();
  await Bun.sleep(15);
  expect(a.rows).toHaveLength(0);
  await until(() => store.covers(bars)[0]?.[1] === 101 * m);
  expect(a.rows.map((x) => x.at)).toEqual([95, 96, 97, 98, 99, 100, 101].map((x) => x * m));
  fake.delay(0);
  step(m);
  fake.skip("candles");
  fake.tick();
  step(m);
  fake.tick();
  await until(() => store.covers(bars)[0]?.[1] === 103 * m);
  expect(a.states.some((s) => s.is === "down")).toBeTrue();
  expect(store.read(bars, [95 * m, 104 * m]).map((x) => x.at)).toEqual(
    Array.from({ length: 8 }, (_, i) => (95 + i) * m)
  );
});

test("新版有消息才交接；新版静默 30 秒仍收旧版", async () => {
  const { hub, fake, install, step } = start(true);
  const a = sink();
  hub.use("a", bars, 99 * m, a);
  await until(() => a.rows.length === 2);
  install(
    manifest,
    code.replace("const item = candle(data, at);", "const item = candle(data, at); if(item) item.v.volume=777;")
  );
  hub.changed("fake");
  await until(() => a.rows.at(-1)?.v.volume === 777 && fake.connected === 1);
  install(manifest, code.replace("let msg;", "return []; let msg;"));
  hub.changed("fake");
  await until(() => fake.connected === 2);
  step(1000);
  fake.tick();
  await until(() => a.rows.at(-1)?.known === end + 1000);
  expect(a.rows.at(-1)!.v.volume).toBe(777);
  step(29000);
  await until(() => fake.connected === 1 && !!a.states.at(-1)?.why);
  expect(a.states.at(-1)?.why).toContain("保留旧版");
  step(1000);
  fake.tick();
  await until(() => a.rows.at(-1)?.known === end + 31000);
  expect(a.rows.at(-1)!.v.volume).toBe(777);
});

test("装死和时钟跳变后重新连接、补齐", async () => {
  const { hub, fake, step: advance, store } = start();
  const timers = spyOn(globalThis, "setInterval");
  const step = (ms: number) => {
    advance(ms);
    for (const [fn, period] of timers.mock.calls) if (period === 1000) fn();
  };
  try {
    const a = sink();
    hub.use("a", bars, 90 * m, a);
    await until(() => a.rows.length === 11);
    fake.silent();
    for (let i = 0; i < 45; i++) step(1000);
    await until(() => a.states.some((s) => s.is === "down"));
    expect(a.states.find((s) => s.is === "down")?.why).toContain("45 秒");
    fake.silent(false);
    step(20000);
    await until(() => fake.opens === 2 && store.covers(bars)[0]?.[1] === 101 * m);
    fake.silent();
    step(10 * m);
    await until(() => a.states.at(-1)?.is === "down");
    expect(a.states.at(-1)!.why).toContain("时钟");
    expect(store.covers(bars)).toEqual([[90 * m, 101 * m]]);
    expect(a.states.at(-1)?.last).toBe(101*m);
    step(1100);
    await until(() => fake.opens === 3 && fake.symbols.includes("A"));
    await Bun.sleep(50);
    expect(a.states.at(-1)?.is).toBe("down");
    fake.silent(false);
    fake.delay(80);
    fake.tick();
    await until(() => fake.opens === 3 && a.states.at(-1)?.is === "filling");
    expect(store.gaps(bars,[101*m,111*m])).toEqual([[101*m,111*m]]);
    await until(() => a.states.at(-1)?.is === "live" && a.rows.at(-1)?.at === 111*m);
    expect(store.covers(bars)).toEqual([[90*m,111*m]]);
    expect(a.rows.filter(x=>x.at>=101*m && x.final!==false).map(x=>x.at))
      .toEqual(Array.from({length:10},(_,i)=>(101+i)*m));
  } finally {
    timers.mockRestore();
  }
});

test("查询和订阅未匹配品种时，联网前提示缺哪条规则",async()=>{
  const {hub,install,fake}=start();
  install({...manifest,symbols:{"*-BTC":"BTC"}});
  await expect(hub.query("q",bars,[0,end])).rejects.toThrow(/A.*symbols/);
  expect(()=>hub.use("v",bars,0,sink())).toThrow(/A.*symbols/);
  expect(fake.requests).toHaveLength(0);
});
