import { afterEach, test, expect } from "bun:test";
import type { Feed, Item, Manifest } from "../base/index";
import { cleanup, start, bars, book, m, end, sink, until } from "./hub.fixture";

afterEach(cleanup);

function calcSpec(name: string, input: string, before: number): Manifest {
  return {
    name,
    title: name,
    about: name,
    needs: { x: { kind: input, before } },
    gives: { out: { kind: "value@1", params: {} } }
  };
}
const rsi: Feed = { module: "rsi", output: "out", params: {}, from: { x: bars } };
const avg: Feed = { ...rsi, module: "avg", from: { x: rsi } };
const formula = `return {calc({inputs:{x}}){
  let a=0,b=0;
  return x.flatMap((p,i)=>{
    if(!i)return [];
    const d=p.v.close-x[i-1].v.close;
    a=(2*a+Math.max(0,d))/3;b=(2*b+Math.max(0,-d))/3;
    return [{at:p.at,v:{value:b?100-100/(1+a/b):100}}];
  });
}}`;
test("两层计算的预热、更新、断线、级联退出，拒绝环和错种类", async () => {
  const { hub, install, step, fake, store } = start(true);
  install(calcSpec("rsi", "candle@1", 5), formula);
  install(
    calcSpec("avg", "value@1", 1),
    `return {calc({inputs:{x}}){
    return x.slice(1).map((p,i)=>({at:p.at,v:{value:(p.v.value+x[i].v.value)/2}}))
  }}`
  );
  const loop = { ...avg, from: { x: avg } };
  expect(() => hub.use("环", loop, 0, sink())).toThrow(/循环/);
  expect(() => hub.use("错", { ...rsi, from: { x: book } }, 0, sink())).toThrow(/candle/);
  const a = sink(),
    sub = hub.use("a", avg, 90 * m, a);
  await until(() => a.rows.length === 11);
  expect(hub.list()).toHaveLength(3);
  expect(store.covers(bars)).toEqual([[84 * m, end]]);
  expect(store.covers(rsi)).toEqual([]);
  expect(store.read(avg, [0, end])).toEqual([]);
  step(m);
  fake.tick();
  await until(() => a.rows.some((x) => x.at === 101 * m));
  const raw = store.read(bars, [84 * m, 101 * m]);
  const expected = new Function(formula)().calc({ inputs: { x: raw } });
  const result = await hub.query("q", avg, [90 * m, 101 * m]);
  expect(result.items.map((x) => x.v.value)).toEqual(
    expected.slice(5).map((x: Item, i: number) => (Number(x.v.value) + expected[i + 4].v.value) / 2)
  );
  expect(result.items.every((x) => x.known === x.at + m)).toBeTrue();
  fake.disconnect();
  await until(() => a.states.at(-1)?.is === "down");
  expect(a.states.at(-1)?.why).toContain("等待");
  sub.drop();
  step(30000);
  await until(() => !hub.list().length);
});
test("直接看 K 线的人还在，停计算不退订 K 线", async () => {
  const { hub, install, step, fake } = start(true);
  install(calcSpec("rsi", "candle@1", 5), formula);
  const a = sink(),
    sub = hub.use("a", rsi, 90 * m, a);
  await until(() => a.rows.length > 0);
  hub.use("b", bars, 90 * m, sink());
  sub.drop();
  step(30000);
  await until(() => hub.list().length === 1);
  expect(fake.symbols).toEqual(["A"]);
  expect(hub.list()[0]!.who).toEqual(["b"]);
});
