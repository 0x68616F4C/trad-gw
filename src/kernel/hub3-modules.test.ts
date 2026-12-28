import { afterEach, expect, test } from "bun:test";
import type { Manifest } from "../base/index";
import { bars, cleanup, end, manifest, sink, start, until } from "./hub.fixture";
import { openModules } from "./modules";
import { openNet } from "../net/index";
import { proposals } from "./permit";

afterEach(cleanup);

test("换版拒绝改输入名、种类或数量", async () => {
  const { store } = start();
  const net = openNet();
  const mods = openModules({ store, now: () => end, net, approve: async () => "yes" });
  try {
    const spec: Manifest = {
      name: "sum", title: "累计", about: "", needs: { x: { kind: "candle@1", before: 3 } },
      gives: { out: { kind: "value@1", unit: "元", params: {}, try: {} } }
    };
    const code = "return {calc({inputs}){return Object.values(inputs)[0].map(({at})=>({at,v:{value:1}}))}}";
    const original = { x: {kind:"candle@1"}, y: {kind:"candle@1"} };
    const submit = (needs: Manifest["needs"]) => mods.submit("人", {name:"sum", manifest:{...spec,needs}, code});
    expect((await submit(original)).live).toBeTrue();
    store.saveVersion({ manifest, code:"", author:"人", checks:[] });
    store.activate("fake",1);
    mods.source("fake")!.follow = () => ({stop() {}});
    mods.hub.use("图", { module: "sum", output: "out", params: {}, from: { x: bars, y: bars } }, end, sink());
    const variants: Manifest["needs"][] = [{...original,z:original.x}, {...original,y:{kind:"value@1"}}, {x:original.x}, {x:original.x,z:original.y}];
    for (const needs of variants) {
      const r = await submit(needs);
      expect(r.live).toBeFalse();
      expect(r.checks.at(-1)?.say).toMatch(/输入.*取消订阅/);
      expect(store.active("sum")).toBe(1);
    }
  } finally { await mods.close(); net.close(); }
});

test("超过五个网站不弹批准窗口", async () => {
  const { store } = start();
  let count = 0;
  const propose = proposals(store, async () => { count++; return "no"; }, new AbortController().signal);
  const hosts = Array.from({length:6},(_,i)=>i+".test");
  expect(await propose("人",{name:"data",title:"行情",why:"查行情",hosts})).toEqual({
    ok:false, say:"每次最多 5 个，请分开申请"
  });
  expect(count).toBe(0);
});

for (const socket of [false,true]) test(socket ? "live 连续失败退避" : "定时连续失败退避且成功复位", async () => {
  const { install, step } = start();
  const out = { ...manifest.gives.candles!, live: socket ? "socket" as const : { every: 1000 } };
  const src = install({...manifest,gives:{candles:out}}, `let n=0; return {
    ${socket?"live":"history"}({now}) {
      if (++n!==8) throw Error("失败");
      return [{at:Math.floor(now/60000)*60000,known:now,final:false,v:{open:1,high:1,low:1,close:1,volume:1}}];
    }
  }`);
  const times: number[] = [];
  let up = false, clock = end;
  src.follow(bars, {items(){}, bad(){}, up(){up=true}, down(_,t){times.push(t-clock)}});
  for (const [i,d] of [1,2,4,8,16,30,30].entries()) {
    await until(()=>times.length>i);
    expect(times[i]).toBe(d*1000);
    clock+=d*1000;
    step(d*1000);
  }
  if (!socket) {
    await until(()=>up);
    clock+=1000;
    step(1000);
    await until(()=>times.length===8);
    expect(times[7]).toBe(1000);
  }
});
