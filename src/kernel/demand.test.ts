import { afterEach, test, expect } from "bun:test";
import type { Span } from "../base/index";
import { cleanup, start, bars, book, code, manifest, m, end, sink, until } from "./hub.fixture";

afterEach(cleanup);

test("缓存先显示，网络迟到仍只发一遍", async () => {
  const { store, fake, hub } = start(true);
  const x = { at: 99 * m, known: end, v: { open: 2, close: 2, high: 2, low: 1, volume: 5 } };
  store.add(bars, 1, [x]);
  store.cover(bars, 1, [99 * m, end]);
  fake.delay(350);
  const a = sink();
  hub.use("cache", bars, 99 * m, a);
  await Bun.sleep(30);
  expect(a.rows).toEqual([x]);
  await until(() => a.rows.length >= 2);
  expect(a.rows.filter((r) => r.at === 99 * m)).toHaveLength(1);
});
test("成交批量去重不丢，断线期间没有覆盖", async () => {
  const { fake, hub, store, step } = start();
  const a = sink(),
    feed = { ...book, output: "trades" };
  let batches = 0;
  hub.use("x", feed, end, {
    ...a,
    now(xs) {
      batches++;
      a.now(xs);
    }
  });
  await until(() => a.rows.length === 1);
  for (let i = 0; i < 100; i++) fake.tick();
  await until(() => a.rows.length === 101);
  expect(batches).toBeLessThanOrEqual(3);
  expect(new Set(a.rows.map((r) => r.id)).size).toBe(101);
  fake.disconnect();
  await until(() => a.states.at(-1)?.is === "down");
  step(2 * m);
  await until(() => a.rows.length === 102);
  expect(store.covers(feed)).toEqual([
    [end, end + 1],
    [end + 2 * m, end + 2 * m + 1]
  ]);
});

test("显示旧历史时只查可见段，补查询不越过右边界", async () => {
  const { hub, log, store } = start(true);
  const span: Span = [10 * m, 25 * m];
  const result = await hub.query("x", bars, span);
  expect(result.items.length).toBe(15);
  expect(log()[0]!.get("to")).toBe(String(span[1]));
  expect(store.covers(bars)).toEqual([span]);
});

test("坏历史行没有覆盖，其他行正常入库", async () => {
  const { hub, install, store, step } = start(true);
  install(manifest, code.replace("return items;", "items[1].v.volume=null;return items;"));
  const r = await hub.query("x", bars, [95 * m, end]);
  expect(r.covers).toEqual([
    [95 * m, 96 * m],
    [97 * m, end]
  ]);
  expect(r.items).toHaveLength(4);
  step(m);
  await until(() => store.events().length > 0);
  expect(store.events().at(-1)!.action).toContain("volume");
});

test("查询时进程死掉要报错；重开后仍在用的人继续收", async () => {
  const { hub, install, step, fake } = start(true);
  const src = install(
    manifest,
    code.replace("const end =", "if(now===6000000)for(let i=0;i<100;i++)console.log(i);const end =")
  );
  const a = sink();
  hub.use("b", book, end, a);
  await until(() => a.rows.length === 1);
  const died = src.gone;
  await expect(hub.query("a", bars, [0, end])).rejects.toThrow(/沙箱|退出/);
  await died;
  expect(a.states.at(-1)!.is).toBe("down");
  step(2000);
  await until(() => fake.symbols.includes("B") && a.rows.length > 1);
});

test("只问正在走的这一根，也要等到新数据", async () => {
  const { hub } = start();
  const rows = await Promise.all(Array.from({ length: 20 }, (_, i) => hub.query("q" + i, bars, [end, end + 1])));
  expect(rows.every((x) => x.items.length === 1 && x.items[0]?.final === false && x.asOf === end)).toBeTrue();
});
test("一直收是持久需求，取消后才倒数退出", async () => {
  const { hub, store, fake, step } = start(true);
  hub.always(book, true);
  await until(() => store.read(book, [end, end + 1]).length === 1);
  expect(store.kept()).toEqual([book]);
  step(40000);
  fake.tick();
  await until(() => store.read(book, [end + 40000, end + 40001]).length === 1);
  hub.always(book, false);
  expect(store.kept()).toEqual([]);
  step(30000);
  await until(() => fake.connected === 0 && !hub.list().length);
});
