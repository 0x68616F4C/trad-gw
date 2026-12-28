import { test, expect, afterEach } from "bun:test";
import { openNet } from "../net/index";
import { openFake } from "../../test/fake/index";
import { openSource } from "./source";
import type { Manifest, Item } from "../base/index";

const dir = import.meta.dir + "/../../test/fake/";
const code = await Bun.file(dir + "module.js").text();
const manifest: Manifest = await Bun.file(dir + "manifest.json").json();
const m = 60000;
const feed = { module: "fake", output: "candles", params: { symbol: "A", period: "1m" } };
const book = { module: "fake", output: "book", params: { symbol: "B" } };
const clean: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (clean.length) await clean.pop()!();
});
async function until(ok: () => boolean) {
  for (let i = 0; i < 250; i++) {
    if (ok()) return;
    await Bun.sleep(5);
  }
  throw Error("等待超时，请检查订阅或沙箱");
}
function start(js = code, spec = manifest) {
  let t = 10 * m;
  const now = () => t,
    fake = openFake({ now, every: 0 });
  const net = openNet({ dial: () => fake.origin, now });
  const src = openSource({
    version: { module: "fake", n: 1, manifest: spec, code: js },
    allowed: new Set(["market.test"]),
    net,
    now
  });
  clean.push(async () => {
    await src.close();
    net.close();
    await fake.close();
  });
  return {
    src,
    fake,
    step(n: number) {
      t += n;
    }
  };
}
function sink() {
  const rows: Item[] = [],
    errors: string[] = [],
    events: string[] = [];
  return {
    rows,
    errors,
    events,
    items(xs: Item[]) {
      rows.push(...xs);
    },
    bad(s: string) {
      errors.push(s);
    },
    up() {
      events.push("up");
    },
    down() {
      events.push("down");
    }
  };
}

test("空值、越界、坏字段逐条报错，留下其余历史", async () => {
  const { src } = start(
    code.replace("return items;", "return [null,...items,{...items[0],at:-1},{...items[0],v:{}}];")
  );
  const result = await src.past(feed, [0, 5 * m]);
  expect(result.items.length).toBe(5);
  expect(result.bad.length).toBe(3);
  expect(result.bad.join()).toContain("open");
});

test("共用连接，漏序号只重订对应盘口，半截消息后正常", async () => {
  const { src, fake, step } = start();
  const a = sink(),
    b = sink();
  src.follow(feed, a);
  src.follow(book, b);
  await until(() => a.rows.length === 1 && b.rows.length === 1);
  fake.half();
  fake.garbage();
  fake.skip();
  step(10);
  fake.tick();
  fake.tick();
  await until(() => b.events.length >= 3 && b.rows.length >= 2);
  expect(b.events).toEqual(["up", "down", "up"]);
  expect(a.events).toEqual(["up"]);
  expect(a.rows).toHaveLength(3);
  expect(fake.opens).toBe(1);
  expect(b.rows.at(-1)!.v.ask).toEqual([
    [101, 1],
    [102, 2]
  ]);
});

test("实时补 known，坏数据不影响同一批里的好数据", async () => {
  const { src, fake, step } = start(
    code
      .replace("return item ?", "if(item) delete item.known; return item ?")
      .replace(
        "[{ output, params: { symbol, period: key }",
        "[{output,params:{symbol,period:key},at:0,v:{}},{ output, params: { symbol, period: key }"
      )
  );
  const a = sink();
  src.follow(feed, a);
  await until(() => a.rows.length === 1);
  step(m + 1);
  fake.tick();
  await until(() => a.rows.length === 3);
  expect(a.rows.map((x) => x.known)).toEqual([10 * m, 11 * m, 11 * m + 1]);
  expect(a.errors.length).toBe(3);
});

test("在等历史时沙箱超时被杀，等待者得到死因，下次能再开", async () => {
  const { src } = start(
    code
      .replace("const end =", "if(from===0) await new Promise(()=>{}); const end =")
      .replace("const say =", "return new Promise(()=>{}); const say =")
  );
  const watch = src.follow(book, sink());
  await expect(src.past(feed, [0, m])).rejects.toThrow(/超时/);
  expect(await src.gone).toContain("超时");
  watch.stop();
  expect((await src.past(feed, [m, 2 * m])).items).toHaveLength(1);
}, 7500);

test("定时取数按到期时间走，停用后不再取", async () => {
  const spec = structuredClone(manifest);
  spec.gives.candles!.live = { every: m };
  const { src, fake, step } = start(code, spec);
  const a = sink(),
    sub = src.follow(feed, a);
  await until(() => a.rows.length > 0);
  expect(fake.requests.length).toBe(1);
  expect(fake.opens).toBe(0);
  step(m - 1);
  await Bun.sleep(90);
  expect(fake.requests.length).toBe(1);
  step(1);
  await until(() => fake.requests.length === 2);
  sub.stop();
  step(m);
  await Bun.sleep(100);
  expect(fake.requests.length).toBe(2);
});
test("空闲 30 秒回收沙箱，下次请求重新加载", async () => {
  const { src, step } = start(
    "let calls=0;" + code.replace("return items;", "items[0].v.volume=++calls;return items;")
  );
  const call = async () => (await src.past(feed, [0, m])).items[0]!.v.volume;
  expect(await call()).toBe(1);
  step(29000);
  expect(await call()).toBe(2);
  step(30000);
  await Bun.sleep(120);
  expect(await call()).toBe(1);
});

test("计算的 known 取到该点为止各路最迟值，不能由模块写早", async () => {
  const spec: Manifest = {
    ...manifest,
    gives: { v: { kind: "value@1", params: {} } },
    needs: { a: { kind: "value@1" }, b: { kind: "value@1" } }
  };
  delete spec.goes;
  const { src } = start("return {calc({inputs}){return inputs.a.map(x=>({...x,known:0}))}}", spec);
  const xs = [1, 2, 3].map((at) => ({ at, known: at, v: { value: at } }));
  const rows = await src.calc(
    { module: "fake", output: "v", params: {} },
    { a: xs, b: [{ at: 2, known: 4, v: { value: 4 } }] }
  );
  expect(rows.map((x) => x.known)).toEqual([1, 4, 4]);
});

test("同线最后一个订阅离开才清记忆，五秒内复用也从空记忆开始", async () => {
  const { src, fake } = start(
    code.replace("let msg;", 'if(text==="???") throw Error("次数"+(mem.n=(mem.n||0)+1)); let msg;')
  );
  const a = sink(),
    b = sink(),
    c = sink();
  const one = src.follow(feed, a);
  const two = src.follow(book, b);
  await until(() => a.rows.length > 0 && b.rows.length > 0);
  fake.garbage();
  await until(() => b.errors.length === 1);
  one.stop();
  fake.garbage();
  await until(() => b.errors.length === 2);
  expect(b.errors[1]).toContain("次数2");
  two.stop();
  src.follow(feed, c);
  await until(() => c.rows.length > 0);
  fake.garbage();
  await until(() => c.errors.length === 1);
  expect(fake.opens).toBe(1);
  expect(c.errors[0]).toContain("次数1");
});

test("暂收也不准把未来时间当成最新行情",async()=>{
  const {src}=start(code.replace("return items;", "return [{...items[0],known:now+60000,final:false}];"));
  const r=await src.past(feed,[0,5*m]);
  expect(r.items).toEqual([]);
  expect(r.bad[0]).toContain("known");
});
