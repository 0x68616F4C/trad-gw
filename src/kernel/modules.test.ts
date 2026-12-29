import { afterEach, expect, spyOn, test } from "bun:test";
import { openFake } from "../../test/fake/index";
import type { Listener } from "./messages";
import type { Manifest } from "../base/index";
import { openNet } from "../net/index";
import { openStore } from "../store/index";
import { openModules } from "./modules";

const dir = import.meta.dir + "/../../test/fake/";
const manifest: Manifest = await Bun.file(dir + "manifest.json").json();
const code = await Bun.file(dir + "module.js").text();
const calc: Manifest = await Bun.file(dir + "calc.json").json();
const js = await Bun.file(dir + "calc.js").text();
const feed = { module: "fake", output: "candles", params: { symbol: "A", period: "1m" } };
for (const [key, out] of Object.entries(manifest.gives)) out.try = key === "candles" ? feed.params : { symbol: "A" };
calc.gives.spread!.try = {};

const onlyBars = { ...manifest, gives: { candles: manifest.gives.candles! } };
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});
function setup() {
  let time = 1700000012345;
  const now = () => time;
  const store = openStore(":memory:", now);
  const fake = openFake({ now, every: 20 });
  const net = openNet({ dial: () => fake.origin });
  const options = { store, net, now, approve: async () => "yes" as const };
  const m = openModules(options);
  cleanup.push(async () => {
    await m.close();
    net.close();
    store.close();
    await fake.close();
  });
  return {
    m,
    store,
    options,
    fake,
    now,
    step(ms: number) {
      time += ms;
    },
  };
}
async function until(test: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (test()) return;
    await Bun.sleep(5);
  }
  throw Error("等待超时，请检查状态");
}

test("样本一次上线，真实 hub 接手，首根收盘核对，退回、停用和重开", async () => {
  const { m, store, options, now, step } = setup();
  const changed = spyOn(m.hub, "changed");
  await m.propose("agent", { name: "fake", title: "行情", why: "测试", hosts: ["market.test"] });
  const submit = () => m.submit("agent", { name: "fake", manifest, code });
  const first = await submit();
  expect(first.checks.filter((c) => c.ok === false)).toEqual([]);
  expect(first.live).toBeTrue();
  expect(changed).toHaveBeenCalledWith("fake");
  expect(first.checks.some((c) => c.ok === null)).toBeTrue();
  const result = await m.hub.query("reader", feed, [now() - 120000, now() + 1]);
  expect(result.items.length).toBeGreaterThan(0);
  await until(() => m.hub.list()[0]?.state.last === Math.floor(now() / 60000) * 60000);
  step(60000);
  await until(() => store.events().some((e) => e.action.includes("首次收盘核对通过")));
  expect((await submit()).live).toBeTrue();
  expect(m.source("fake")?.version.n).toBe(2);
  m.rollback("user", "fake", 1);
  expect(store.active("fake")).toBe(1);
  expect(store.versions("fake")[1]?.hidden).toBeTrue();
  expect(m.list()[0]?.versions.map(v=>[v.n,v.ok,v.hidden])).toEqual([[2,false,true],[1,true,undefined]]);
  expect(m.source("fake")?.version.n).toBe(1);
  m.stop("user", "fake");
  expect(m.source("fake")).toBeNull();
  await m.close();
  const next = openModules(options);
  try {
    expect(next.list()[0]?.live).toBeFalse();
    next.start("user", "fake");
    expect(next.source("fake")?.version.n).toBe(1);
    expect(next.draft("fake")?.n).toBe(2);
  } finally {
    await next.close();
  }
});

test("计算样本试算成功，错误新版不动当前版", async () => {
  const { m, store } = setup();
  const good = await m.submit("agent", { name: "spread", manifest: calc, code: js });
  expect(good.live).toBeTrue();
  const bad = await m.submit("agent", {
    name: "spread",
    manifest: calc,
    code: "return {\ncalc(){\nthrow Error('不对')\n}}",
  });
  expect(bad.checks.at(-1)?.say).toContain("第 3 行");
  expect(store.active("spread")).toBe(1);
  expect(m.draft("spread")?.errors[0]).toContain("不对");
});

test("真实沙箱异常退出，超出五分钟的不计，连续三次自动停用", async () => {
  const { m, step } = setup();
  const spec = structuredClone(calc);
  spec.gives.spread!.params = { mode: { type: "text", default: "ok" } };
  const body = js.replace(
    "calc({ inputs }) {",
    'calc({ inputs,params }) {if(params.mode==="bad")for(let i=0;i<100;i++)console.log(i);',
  );
  expect((await m.submit("a", { name: "spread", manifest: spec, code: body })).live).toBeTrue();
  for (let i = 0; i < 4; i++) {
    if (i === 1) step(300001);
    const src = m.source("spread")!;
    expect(src).not.toBeNull();
    await expect(src.calc({ module: "spread", output: "spread", params: { mode: "bad" } }, { book: [] })).rejects
      .toThrow();
    await src.gone;
    await until(() => m.source("spread") !== src);
  }
  expect(m.source("spread")).toBeNull();
  expect(m.draft("spread")?.errors[0]).toContain("自动停用");
  m.start("user", "spread");
  expect(m.source("spread")).not.toBeNull();
});

test("进程死后重开，超过 30 秒才来数据也要接着收", async () => {
  const { m, fake, step } = setup();
  const crash = code.replace("const end =", 'if(params.symbol==="CRASH")for(let i=0;i<100;i++)console.log(i);const end =');
  expect(crash).not.toBe(code);
  await m.propose("a", { name: "fake", title: "行情", why: "测试", hosts: ["market.test"] });
  expect((await m.submit("a", { name: "fake", manifest: onlyBars, code: crash })).live).toBeTrue();
  let got = 0;
  m.hub.use("a", feed, 1700000012345 - 60000, { past() {}, now() { got++; }, state() {} });
  await until(() => got > 0);
  const src = m.source("fake");
  // 像合盖睡眠一样，重开的进程连上了，但隔了很久才有下一条。
  fake.silent();
  await expect(m.hub.query("b", { ...feed, params: { symbol: "CRASH", period: "1m" } }, [0, 60000])).rejects.toThrow();
  await until(() => m.source("fake") !== src && fake.connected === 1);
  step(31000);
  await Bun.sleep(200);
  got = 0;
  fake.silent(false);
  await until(() => got > 0);
  expect(m.hub.list().find(x => x.who.includes("a"))!.state.is).toBe("live");
});

test("用户停用优先于已经在查的新版，重开后仍停用", async () => {
  const { m, fake, store, options } = setup();
  store.permit("fake", "market.test");
  expect((await m.submit("a", { name: "fake", manifest, code })).live).toBeTrue();
  fake.delay(40);
  const work = m.submit("a", { name: "fake", manifest, code });
  expect(m.draft("fake")?.checks.at(-1)?.say).toContain("还在查");
  m.stop("user", "fake");
  const report = await work;
  expect(report.ok).toBeTrue();
  expect(report.live).toBeFalse();
  expect(store.active("fake")).toBe(1);
  await m.submit("a", { name: "fake 启用", manifest, code });
  await m.close();
  const restored = openModules(options);
  try {
    expect(restored.source("fake")).toBeNull();
  } finally {
    await restored.close();
  }
});

test("第三批前遇到收盘，检查发现历史与实时不同", async () => {
  const { m, fake, step, store } = setup();
  store.permit("fake", "market.test");
  const bad = code.replace(
    "const item = candle(data, at);",
    "const item = candle(data, at); if(extra)item.v.volume++;",
  );
  const work = m.submit("a", { name: "fake", manifest: onlyBars, code: bad });
  await until(() => fake.symbols.includes("A"));
  step(60000);
  fake.tick();
  const result = await work;
  expect(result.live).toBeFalse();
  expect(result.checks.find(c => c.what === "candles 前后对不对得上" && c.ok === false)?.say).toMatch(/实时收盘.*历史.*volume/);
});

test("上线后才出现第一根走完的数据，核对失败能在 draft 里查到", async () => {
  const { m, store, step, now } = setup();
  store.permit("fake", "market.test");
  const bad = code.replace(
    "const item = candle(data, at);",
    "const item = candle(data, at); if(extra)item.v.volume++;",
  );
  const result = await m.submit("a", { name: "fake", manifest, code: bad });
  expect(result.live).toBeTrue();
  const sub = m.hub.use("a", feed, now() - 60000, { past() {}, state() {}, now() {} });
  try {
    await until(() => m.hub.list()[0]?.state.last === Math.floor(now() / 60000) * 60000);
    step(60000);
    await until(() => !!m.draft("fake")?.errors.some((s) => s.includes("实时收盘")));
    expect(m.draft("fake")?.checks.find((c) => c.what.includes("前后"))?.ok).toBeFalse();
  } finally {
    sub.drop();
  }
});

test("回放使用两份独立 mem，识别依赖全局状态的 read", async () => {
  const { m, store } = setup();
  store.permit("fake", "market.test");
  const bad = "let count=0;\n" +
    code.replace("const item = candle(data, at);", "const item = candle(data, at); item.v.volume+=count++;");
  const report = await m.submit("a", { name: "fake", manifest, code: bad });
  expect(report.live).toBeFalse();
  expect(report.checks.find(c => c.what === "candles 实时通不通" && c.ok === false)?.say).toMatch(/read.*原文.*两次读出/);
});

test("许可收回后，已经启用的模块也不能继续请求历史", async () => {
  const { m, store, fake, now } = setup();
  store.permit("fake", "market.test");
  expect((await m.submit("a", { name: "fake", manifest, code })).live).toBeTrue();
  const src = m.source("fake")!;
  store.revoke("fake", "market.test");
  const before = fake.requests.length;
  await expect(src.past(feed, [now() - 120000, now()])).rejects.toThrow(/批准/);
  expect(fake.requests).toHaveLength(before);
});

test("新清单移除正被订阅的产出时，保留原版并写明不能换的原因", async () => {
  const { m, store, now } = setup();
  store.permit("fake", "market.test");
  expect((await m.submit("a", { name: "fake", manifest, code })).live).toBeTrue();
  const sub = m.hub.use("a", feed, now() - 60000, { past() {}, state() {}, now() {} });
  try {
    const next = structuredClone(manifest);
    delete next.gives.candles;
    const result = await m.submit("a", { name: "fake", manifest: next, code });
    expect(result.live).toBeFalse();
    expect(result.checks.at(-1)?.say).toContain("candles");
    expect(store.active("fake")).toBe(1);
  } finally {
    sub.drop();
  }
});

test("关闭时取消尚在等待行情的检查，不能迟到上线", async () => {
  const { m, fake, store } = setup();
  fake.silent();
  store.permit("fake", "market.test");
  const work = m.submit("a", { name: "fake", manifest, code });
  await until(() => fake.connected === 1);
  await m.close();
  expect((await work).live).toBeFalse();
  expect(store.active("fake")).toBeNull();
  await until(() => fake.connected === 0);
});

test("重开不读流水，停用、最近错误和收盘核对结果仍在", async () => {
  const { m, store, now, options, step } = setup();
  store.permit("fake", "market.test");
  const bad = code.replace(
    "const item = candle(data, at);",
    "const item = candle(data, at); if(extra)item.v.volume++;",
  );
  expect((await m.submit("a", { name: "fake", manifest, code: bad })).live).toBeTrue();
  m.hub.use("a", feed, now() - 60000, { past() {}, state() {}, now() {} });
  await until(() => m.hub.list()[0]?.state.last === Math.floor(now() / 60000) * 60000);
  step(60000);
  await until(() => !!m.draft("fake")?.errors.some((s) => s.includes("实时收盘")));
  m.stop("user", "fake");
  await m.close();
  store.event("other", '模块 {"name":"fake","op":"启用"}');
  const read = spyOn(store, "events");
  const next = openModules(options);
  try {
    expect(read).not.toHaveBeenCalled();
    expect(next.list()[0]?.live).toBeFalse();
    expect(next.draft("fake")?.errors[0]).toContain("实时收盘");
    expect(next.draft("fake")?.checks.find((c) => c.what.includes("前后"))?.ok).toBeFalse();
  } finally {
    await next.close();
  }
});

test("刚收到实时收盘，历史尚未发布时核对标为未查到", async () => {
  const { m, fake, step, store, options } = setup();
  store.permit("fake", "market.test");
  const http = options.net.http;
  options.net.http = async (gate, request) => {
    const reply = await http(gate, request);
    return fake.opens ? { ...reply, body: "[]" } : reply;
  };
  fake.speed(0);
  const work = m.submit("a", { name: "fake", manifest: onlyBars, code });
  await until(() => fake.symbols.includes("A"));
  step(60000);
  fake.tick();
  fake.speed(20);
  const report = await work;
  expect(report.live).toBeTrue();
  expect(report.checks.find((c) => c.what.includes("前后"))?.ok).toBeNull();
});

test("用户停用后再次提交通过的代码不能自行启用", async()=>{
  const {m}=setup();
  const send=()=>m.submit("会话",{name:"spread",manifest:calc,code:js});
  expect((await send()).live).toBeTrue();
  m.stop("用户","spread");
  expect((await send()).live).toBeFalse();
  expect(m.source("spread")).toBeNull();
});

test("正在使用的产出不能原地改变单位",async()=>{
  const {m,store,now}=setup();
  const spec={...onlyBars,gives:{candles:{...onlyBars.gives.candles!,unit:"元"}}};
  store.saveVersion({manifest:spec,code,author:"用户",checks:[{ok:true}]});
  store.activate("fake",1);
  m.source("fake")!.follow=()=>({stop(){}});
  store.permit("fake","market.test");
  m.hub.use("图",feed,now(),{past(){},now(){},state(){}});
  const result=await m.submit("会话",{name:"fake",manifest:{...spec,gives:{candles:{...spec.gives.candles,unit:"分"}}},code});
  expect(result.live).toBeFalse();
  expect(result.checks.at(-1)?.say).toContain("单位");
});

test("停用后不能再给图发积压的半根",async()=>{
  const {m,store,now}=setup();
  store.saveVersion({manifest,code,author:"用户",checks:[]});
  store.activate("fake",1);
  let send!: Listener;
  m.source("fake")!.follow=(_,on)=>{send=on;on.up();return {stop(){}}};
  const rows:number[]=[];
  const at=Math.floor(now()/60000)*60000;
  let live=false;
  m.hub.use("图",feed,at,{past(){},now(xs){rows.push(xs.length)},state(s){live=s.is==="live"}});
  await until(()=>live);
  send.items([{at,known:now(),final:false,v:{close:1}}]);
  m.stop("用户","fake");
  await Bun.sleep(30);
  expect(rows).toEqual([]);
});

test("图关掉也不能给已有历史换单位",async()=>{
  const {m,store,now}=setup();
  const spec={...onlyBars,gives:{candles:{...onlyBars.gives.candles!,unit:"元"}}};
  store.saveVersion({manifest:spec,code,author:"用户",checks:[{ok:true}]});
  store.activate("fake",1);
  store.permit("fake","market.test");
  const at=Math.floor(now()/60000)*60000-60000;
  store.add(feed,1,[{at,known:at+60000,v:{open:1,close:1,high:1,low:1,volume:1}}]);
  store.cover(feed,1,[at,at+60000]);
  const change={...spec,gives:{candles:{...spec.gives.candles,unit:"分"}}};
  const result=await m.submit("会话",{name:"fake",manifest:change,code});
  expect(result.live).toBeFalse();
  const r=await m.hub.query("查",feed,[at,at+60000]);
  expect([r.items[0]?.v.close,m.list()[0]?.manifest?.gives.candles?.unit]).toEqual([1,"元"]);
});

test("新版加默认参数不能把原订阅留在另一个键上",async()=>{
  const {m,store,now}=setup();
  store.saveVersion({manifest:onlyBars,code,author:"用户",checks:[{ok:true}]});
  store.activate("fake",1);
  store.permit("fake","market.test");
  m.source("fake")!.follow=()=>({stop(){}});
  m.hub.use("图",feed,now(),{past(){},now(){},state(){}});
  const old=onlyBars.gives.candles;
  const next={...old,params:{...old.params,mode:{type:"text",default:"spot"}}};
  const result=await m.submit("会话",{name:"fake",manifest:{...onlyBars,gives:{candles:next}},code});
  expect(result.live).toBeFalse();
  expect(result.checks.at(-1)?.say).toContain("参数");
});

test("删掉再加回的取数产出核对所有上线版，含收起版，不含草稿", async () => {
  const {m,store}=setup();
  store.permit("fake","market.test");
  const spec=(unit:string)=>({...manifest,gives:{candles:{...manifest.gives.candles!,unit}}});
  const save=(manifest:Manifest)=>store.saveVersion({manifest,code,author:"用户",checks:[{ok:true}]});
  store.activate("fake",save(spec("USDT")));
  store.activate("fake",save({...manifest,gives:{book:manifest.gives.book!}}));
  const send=(unit:string)=>m.submit("会话",{name:"fake",manifest:spec(unit),code});
  const bad=await send("元");
  expect(bad.checks.at(-1)?.say).toContain("单位");
  expect(bad.live).toBeFalse();
  store.hide("fake",1);
  const draft=save(spec("元"));
  const current=save({...manifest,gives:{book:manifest.gives.book!}});
  store.activate("fake",current);
  expect(()=>m.rollback("用户","fake",draft)).toThrow("单位");
  expect(store.active("fake")).toBe(current);
  expect((await send("USDT")).live).toBeTrue();
});

test("正在收时新增盘口、换版再退回，旁边模块逐批不停",async()=>{
  const {m,store,now,step,fake}=setup();
  const {sink}=await import("./hub.fixture");
  for(const name of ["fake","other"]){
    store.permit(name,"market.test");
    store.saveVersion({manifest:{...onlyBars,name},code,author:"test",checks:[{ok:true}]});
    store.activate(name,1);
  }
  const a=sink(), b=sink();
  const from=Math.floor(now()/60000)*60000;
  m.hub.use("原图",feed,from,a);
  m.hub.use("旁边",{...feed,module:"other"},from,b);
  await until(()=>a.rows.length>0&&b.rows.length>0);
  b.states.length=0;
  const next={...onlyBars,gives:{...onlyBars.gives,book:manifest.gives.book!}};
  for(const n of [2,3,1]){
    if(n===1)m.rollback("用户","fake",1);
    else {
      const js=code.replace("return item ?", "if(item&&!extra)item.v.volume="+n+";return item ?");
      const work=m.submit("会话",{name:"fake",manifest:next,code:js});
      step(1);fake.tick();
      await until(()=>b.rows.at(-1)?.known===now());
      expect((await work).live).toBeTrue();
    }
    step(1);fake.tick();
    await until(()=>b.rows.at(-1)?.known===now() && a.rows.at(-1)?.known===now() &&
      (n===1 ? a.rows.at(-1)?.v.volume!==3 : a.rows.at(-1)?.v.volume===n));
    expect(m.source("fake")?.version.n).toBe(n);
    expect(b.states).toEqual([]);
    expect(a.states.some(s=>["off","down","error"].includes(s.is))).toBeFalse();
  }
});
