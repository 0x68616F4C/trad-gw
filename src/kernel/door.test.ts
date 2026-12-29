import { expect, test, afterEach } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { connect, type Ask, type Role, type Push, type Client } from "../door";
import { fakeDesk } from "../desk";
import { openFake } from "../../test/fake";
import { openStore } from "../store";
import { openNet } from "../net";
import { bars, code, end, m, manifest, until } from "./hub.fixture";
import type { Approver } from "./modules";
import { openKernel } from "./main";

const clean: (() => Promise<void>)[] = [];
afterEach(async () => { while (clean.length) await clean.pop()!(); });

function setup(approve: Approver = async () => "no") {
  const home = mkdtempSync("/tmp/gw-door-");
  let time = end;
  const now = () => time;
  const fake = openFake({ now, every: 0 });
  const net = openNet({ dial: () => fake.origin });
  const seed = openStore(home+"/store.db",now);
  const spec = structuredClone(manifest);
  for (const [k,out] of Object.entries(spec.gives)) out.try=k==="candles"?bars.params:{symbol:"A"};
  seed.saveVersion({manifest:spec, code, author:"test", checks:[{what:"测试",ok:true,say:"通过"}]});
  seed.activate("fake", 1);
  seed.permit("fake","market.test");
  seed.close();
  const kernel = openKernel({ home, build:"test", now, net, approve });
  const { store } = kernel;
  const clients: Client[] = [];
  const desk = fakeDesk();
  const opened: string[] = [];
  const messages: Push[] = [];
  const arrivals = new Map<Push,number>();
  async function guest(as: Role, read = false, where = "a", block?: string) {
    const c = await connect({as, read, where, block, build:"test"}, {
      home, on(msg) {arrivals.set(msg,performance.now());messages.push(msg);},
      desk: as === "desk" ? {...desk, async open(o) {
        const id = await desk.open({...o, argv:["/bin/sleep","30"]});
        opened.push(id);
        return id;
      }} : undefined,
    });
    clients.push(c);
    return c;
  }
  clean.push(async () => {
    for (const c of clients) c.close();
    for (const id of opened) await desk.close(id);
    await kernel.close();
    await fake.close();
    rmSync(home,{recursive:true,force:true});
  });
  return {home, kernel, desk, fake, guest, messages, arrivals, store, step(n:number) { time += n; }};
}

test("五种权限逐项拒绝越权，不能伪造身份或批准", async () => {
  const {guest} = setup();
  for (const role of ["agent","read","block","start","desk"] as const) {
    const c = await guest(role === "read" ? "agent" : role, role === "read");
    expect(await c.call({do:"find"})).toHaveProperty("modules");
    for (const [ops, roles] of [
      ["propose write show mark switch", ["agent","start"]],
      ["use drop more pick undo", ["block"]], ["open setting", ["block","start"]],
      ["rollback stop start forget", ["start"]], ["seen", ["desk"]],
      ["approve hello replace constructor __proto__", []],
    ] as const) for (const op of ops.split(" ")) {
      if (!(roles as readonly string[]).includes(role))
        await expect(c.call({do:op,as:"start",read:false} as unknown as Ask)).rejects.toThrow(/无权|不支持/);
    }
  }
});

test("无握手、半行、坏 JSON、超长行、不读回复都不能拖住其他客人", async () => {
  const {home,guest} = setup();
  const path = home + "/gw.sock";
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const c = await guest("agent");
  const hello = '{"do":"hello","as":"agent","build":"test"}\n';
  const peers = ["{}\n",hello+'{"id":',hello+"?\n","x".repeat(10*1024**2)+"\n",
    hello + '{"do":"find","id":1}\n'.repeat(30000)].map(s => {
      const p = createConnection(path);
      p.on("error",()=>{});
      p.on("connect",()=>p.write(s));
      return p;
    });
  try {
    const short = createConnection(path);
    short.on("error",()=>{});
    short.end(hello+'{"do":"find","id":1}\n');
    await Bun.sleep(80);
    const t = performance.now();
    expect(await c.call({do:"find"})).toHaveProperty("blocks");
    expect(performance.now()-t).toBeLessThan(200);
  } finally { for (const p of peers) p.destroy(); }
});

test("开图、选区、修订收盘不改标记、离开满三十秒停连，回来补缺", async () => {
  const {guest, messages, arrivals, store, fake, desk, kernel, step} = setup();
  await guest("desk");
  const a = await guest("agent");
  const menu = {block:"chart" as const,title:"测试",panes:[{layers:[{as:"candles",feed:bars}]}]};
  const {block,where} = await a.call({do:"show",menu});
  const start = performance.now();
  const b = await guest("block",false,where,block);
  await b.call({do:"use",sub:"x",feed:bars,from:end-5*m});
  await until(()=>messages.some(x=>x.do==="past" && x.items.length>=5));
  console.log("hello 到首批毫秒", arrivals.get(messages.find(x=>x.do==="past" && x.items.length>=5)!)!-start);
  expect(messages.some(x=>x.do==="menu")).toBeTrue();
  expect(messages.some(x=>x.do==="seen" && x.here)).toBeTrue();
  await until(()=>fake.symbols.length===1);
  await Bun.sleep(120);
  const samples:number[]=[];
  for (let i=1;i<=12;i++) {
    step(500);
    const t=performance.now();
    fake.tick();
    const sample=()=>messages.find(x=>x.do==="now" && x.items.some(r=>r.known===end+i*500));
    await until(()=>!!sample());
    samples.push(arrivals.get(sample()!)!-t);
  }
  console.log("假站发到客人毫秒", samples.map(n=>n.toFixed(2)).join(" "));
  await b.call({do:"pick",feed:bars,from:end-m,to:end});
  expect((await a.call({do:"find"})).pick?.span).toEqual([end-m,end]);
  const at = end-m;
  await expect(a.call({do:"mark",feed:bars,at,text:"涨了３"})).rejects.toThrow(/数字/);
  const text = "{open} {high} {low} {close} {change}";
  await a.call({do:"mark",feed:bars,at,text});
  expect(store.marks(bars)[0]?.text).toBe(text);
  const marked=()=>messages.findLast(x=>x.do==="marks")?.items[0]?.text;
  await until(()=>!!marked());
  const original=marked();
  fake.send(JSON.stringify(["candles","A",end+6000,"1m",[at,100,108,99,105,1],true]));
  fake.send(JSON.stringify(["candles","A",end+1000,"1m",[at,100,108,99,102,1],true]));
  await until(()=>messages.some(x=>x.do==="now" && x.items.some(r=>r.at===at && r.v.close===102)));
  expect((await a.call({do:"query",feed:bars,from:at,to:end})).items[0]?.v.close).toBe(102);
  expect(marked()).toBe(original);
  desk.place(where,false);
  await until(()=>kernel.modules.hub.list().every(x=>!x.who.length));
  await until(()=>messages.some(x=>x.do==="seen" && !x.here));
  step(30000);
  await until(()=>fake.connected===0);
  step(3*m);
  messages.length=0;
  desk.place(where,true);
  await until(()=>fake.connected===1 && store.gaps(bars,[end,end+3*m]).length===0);
  expect(messages.some(x=>x.do==="seen" && x.here)).toBeTrue();
  await until(()=>messages.some(x=>(x.do==="now"||x.do==="past") && x.items.some(r=>r.at===end+m)));
});

test("数据目录中途被删，没人用时内核仍会退出",async()=>{
  const home=mkdtempSync("/tmp/gw-gone-");
  let time=end;
  const kernel=openKernel({home,build:"test",now:()=>time,approve:async()=>"no"});
  try {
    rmSync(home,{recursive:true,force:true});
    time+=600001;
    const left=await Promise.race([kernel.gone.then(()=>true),Bun.sleep(1500).then(()=>false)]);
    expect(left).toBe(true);
  } finally {
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("空闲期限用可拨快的钟，一直收不退出",async()=>{
  const {guest,kernel,step} = setup();
  const c = await guest("start");
  await c.call({do:"switch",feed:bars,on:true});
  c.close();
  await Bun.sleep(30);
  step(601000);
  await Bun.sleep(120);
  const b = await guest("start");
  await b.call({do:"switch",feed:bars,on:false});
  b.close();
  await Bun.sleep(30);
  step(600001);
  await kernel.gone;
});

test("无权限不能改，非法菜单不存版，合法更新推送，后开的在上一块下方",async()=>{
  const {guest,store,messages}=setup();
  await guest("desk");
  const a=await guest("agent");
  const menu={block:"chart" as const,title:"甲",panes:[{layers:[{as:"candles",feed:bars}]}]};
  const one=await a.call({do:"show",menu});
  await guest("block",false,one.where,one.block);
  for (const bad of [
    {...menu,value:1},
    {...menu,panes:[{layers:[{as:"line",feed:bars}]}]},
    {...menu,panes:[{layers:[{as:"candles",feed:{...bars,output:"none"}}]}]},
  ]) await expect(a.call({do:"show",block:one.block,menu:bad})).rejects.toThrow(/删除|请换成|请从/);
  const next={...menu,title:"乙"};
  await a.call({do:"show",block:one.block,menu:next});
  await until(()=>messages.some(x=>x.do==="menu" && x.menu.title==="乙"));
  expect(store.previous(one.block)).toEqual(menu);
  const two=await a.call({do:"show",menu});
  expect((await a.call({do:"find"})).blocks.at(-1)?.beside).toBe(one.where);
  await a.call({do:"show",block:two.block,menu:null});
  expect((await a.call({do:"find"})).blocks).toHaveLength(1);
});

test("慢读真实 socket：大历史写一半后积压多批，恢复时只收到最后一批实时数据", async()=>{
  const {home,store,fake,guest,kernel,step}=setup();
  const from=end-3000*m;
  store.add(bars,1,Array.from({length:3000},(_,i)=>({
    at:from+i*m,known:from+(i+1)*m,v:{open:1,high:2,low:1,close:2,volume:1},
  })));
  store.cover(bars,1,[from,end]);
  const c=await guest("agent");
  const sock=createConnection(home+"/gw.sock");
  const received:Push[]=[];
  let left="";
  sock.pause();
  sock.on("error",()=>{});
  sock.on("data",b=>{
    const parts=(left+b.toString()).split("\n");
    left=parts.pop()!;
    for(const line of parts) received.push(JSON.parse(line));
  });
  try {
    sock.write(JSON.stringify({do:"hello",as:"block",build:"test"})+"\n"+
      JSON.stringify({id:1,do:"use",sub:"slow",feed:bars,from})+"\n");
    await until(()=>fake.symbols.includes("A"));
    await until(()=>kernel.modules.hub.list()[0]?.state.is==="live");
    for(let i=0;i<8;i++) {step(1000);fake.tick();await Bun.sleep(110);}
    step(m);fake.tick();await Bun.sleep(130);
    step(1000);fake.tick();await Bun.sleep(130);
    const at=performance.now();
    await c.call({do:"find"});
    expect(performance.now()-at).toBeLessThan(100);
    sock.resume();
    await until(()=>received.some(x=>x.do==="now" && x.items.some(r=>r.known===end+m+9000)));
    const batches=received.filter(x=>x.do==="now");
    expect(batches).toHaveLength(1);
    expect(batches[0]?.items.map(x=>[x.at,x.final!==false])).toEqual([[end,true],[end+m,false]]);
    expect(received.some(x=>x.do==="past" && x.items.length===3000)).toBeTrue();
  } finally {sock.destroy();}
});

test("经门调用真实模块管理、只读查询、退回和停启",async()=>{
  const {guest,fake}=setup();
  const a=await guest("agent");
  const s=await guest("start");
  const r=await guest("agent",true);
  const spec=(await r.call({do:"find"})).modules[0]!.manifest!;
  expect((await r.call({do:"draft",name:"fake"}))?.code).toBe(code);
  expect((await a.call({do:"propose",name:"fake",title:"行情",why:"测试",hosts:["other.test"]})).ok).toBeFalse();
  fake.speed(20);
  const report=await a.call({do:"write",name:"fake",manifest:spec,code});
  expect(report.live,JSON.stringify(report.checks)).toBeTrue();
  await s.call({do:"rollback",name:"fake",n:1});
  await s.call({do:"stop",name:"fake"});
  await expect(r.call({do:"query",feed:bars,from:end-m,to:end})).rejects.toThrow(/启用/);
  await s.call({do:"start",name:"fake"});
  expect((await r.call({do:"query",feed:bars,from:end-m,to:end})).items).toHaveLength(1);
});

test("换版时块重连，恢复 more 的范围，不重放标记写入", async()=>{
  const {guest,home,kernel,messages,store,fake}=setup();
  const block=await guest("block");
  const agent=await guest("agent");
  await block.call({do:"use",feed:bars,sub:"persist",from:end-m});
  await until(()=>store.gaps(bars,[end-m,end]).length===0);
  await block.call({do:"more",sub:"persist",from:end-5*m});
  await until(()=>store.gaps(bars,[end-5*m,end]).length===0);
  await agent.call({do:"mark",feed:bars,at:end-m,text:"收盘{close}"});
  await block.call({do:"use",feed:bars,sub:"another",from:end-m});
  messages.length=0;
  await kernel.close("second");
  const next=openKernel({home,build:"second",now:()=>end,net:openNet({dial:()=>fake.origin})});
  try {
    await until(()=>block.connected && block.build==="second" && messages.some(x=>x.do==="past" && x.items.length>=5));
    const down=messages.flatMap(x=>x.do==="state" && x.state.is==="down" &&
      x.state.why==="网关已断开，正在重连" ? [x.sub] : []);
    expect(down).toEqual(["persist","another"]);
    expect(next.store.marks(bars)).toHaveLength(1);
    expect(next.store.marks(bars)[0]?.session).toBe("a");
  } finally {
    block.close();agent.close();
    await next.close();
  }
});

test("错误的块编号和重复接法在握手时就拒绝，不启动替代内核",async()=>{
  const {guest}=setup();
  await guest("desk");
  await expect(guest("desk")).rejects.toThrow(/已有界面/);
  await expect(guest("block",false,"w","missing")).rejects.toThrow(/找不到块/);
});

test("更新不在窗口里的块要回报不可见", async () => {
  const { guest } = setup();
  const desk = await guest("desk");
  const agent = await guest("agent");
  const menu = { block: "table" as const, title: "行情", feed: bars };
  const { block, where } = await agent.call({ do: "show", menu });
  await desk.call({ do: "seen", where, here: false, visible: false});
  expect(await agent.call({ do: "show", block, menu })).toMatchObject({ here: false });
});

test("模块停用时订阅，启用后自动接上，取消的订阅不复活", async () => {
  const { guest, messages } = setup();
  const start = await guest("start");
  const block = await guest("block");
  await start.call({ do: "stop", name: "fake" });
  for (const sub of ["keep", "drop"]) {
    await block.call({ do: "use", sub, feed: bars, from: end - m });
  }
  expect(messages.some(x => x.do === "state" && x.state.is === "error")).toBeTrue();
  await block.call({ do: "drop", sub: "drop" });
  await start.call({ do: "start", name: "fake" });
  await until(() => messages.some(x => x.do === "past" && x.sub === "keep" && x.items.length > 0));
  expect(messages.some(x => x.do === "past" && x.sub === "drop")).toBeFalse();

  await start.call({ do: "stop", name: "fake" });
  await block.call({ do: "use", sub: "rollback", feed: bars, from: end - m });
  await start.call({ do: "rollback", name: "fake", n: 1 });
  await until(() => messages.some(x => x.do === "past" && x.sub === "rollback" && x.items.length > 0));
});

test("后加标记只查对应毫秒，实时更新不重查、不重发相同文字", async () => {
  const { guest, messages, kernel, fake, step, store } = setup();
  const block = await guest("block");
  const start = await guest("start");
  const at = end - m;
  await block.call({ do: "use", sub: "x", feed: bars, from: at });
  await until(() => messages.some(x => x.do === "past" && x.items.length > 0));
  const spans: number[][] = [];
  const hub = kernel.modules.hub;
  const query = hub.query;
  hub.query = (who, feed, span) => {
    spans.push(span);
    return query(who, feed, span);
  };
  await start.call({ do: "mark", feed: bars, at, text: "{close}" });
  await until(() => messages.some(x => x.do === "marks" && x.items.length && x.items[0]?.text !== "—"));
  const marks = store.related;
  let reads = 0;
  store.related = feed => {
    reads++;
    return marks(feed);
  };
  messages.length = 0;
  step(1000);
  fake.tick();
  await until(() => messages.some(x => x.do === "now"));
  await start.call({ do: "forget", session: "other" });
  await block.call({ do: "find" });
  expect(reads).toBe(0);
  expect(spans).toEqual([[at, at + 1]]);
  expect(messages.some(x => x.do === "marks")).toBeFalse();
  await start.call({ do: "forget", session: "a" });
  await until(() => messages.some(x => x.do === "marks" && !x.items.length));
});

test("算出来的历史不入库，后加标记能补值，再加同刻标记仍有值", async () => {
  const { guest, messages, store } = setup();
  const feed = { module: "line", output: "line", params: {}, from: { bars } };
  store.saveVersion({
    manifest: {
      name: "line", title: "线", about: "收盘价",
      needs: { bars: { kind: "candle@1" } },
      gives: { line: { kind: "value@1", params: {}, try: {}, unit: "元" } },
    },
    code: `return {
      calc({ inputs }) {
        return inputs.bars.map(({ at, v }) => ({ at, v: { value: v.close } }));
      }
    }`,
    author: "test",
    checks: [{ what: "测试", ok: true, say: "通过" }],
  });
  store.activate("line", 1);
  const block = await guest("block");
  const agent = await guest("agent");
  const at = end - m;
  await block.call({ do: "use", sub: "line", feed, from: at });
  const value = () => messages.flatMap(x => x.do === "past" ? x.items : []).find(x => x.at === at)?.v.value;
  await until(() => value() !== undefined);
  expect(store.read(feed, [at, end])).toEqual([]);
  await agent.call({ do: "mark", feed, at, text: "{value}" });
  const last = () => messages.findLast(x => x.do === "marks")?.items;
  await until(() => last()?.[0]?.text === String(value()));
  await agent.call({ do: "mark", feed, at, text: "收盘{value}" });
  await until(() => last()?.length === 2);
  expect(last()?.map(x => x.text)).toEqual([String(value()), "收盘" + value()]);
});

test("已经在收的块停启后继续收到实时行情", async () => {
  const { guest, messages, fake, step } = setup();
  const start = await guest("start");
  const block = await guest("block");
  await block.call({ do: "use", sub: "x", feed: bars, from: end - m });
  await until(() => messages.some(x => x.do === "state" && x.state.is === "live"));
  await start.call({ do: "stop", name: "fake" });
  await until(() => messages.some(x => x.do === "state" && x.state.is === "off"));
  messages.length = 0;
  await start.call({ do: "start", name: "fake" });
  await until(() => messages.some(x => x.do === "state" && x.state.is === "live"));
  step(1000);
  fake.tick();
  await until(() => messages.some(x => x.do === "now" && x.items.some(r => r.known === end + 1000)));
});

test("隐藏时清除最后一个标记，回来时清空旧文字", async () => {
  const { guest, messages } = setup();
  const desk = await guest("desk");
  const start = await guest("start");
  const block = await guest("block");
  const at = end - m;
  await start.call({ do: "mark", feed: bars, at, text: "收盘" });
  await block.call({ do: "use", sub: "x", feed: bars, from: at });
  await until(() => messages.some(x => x.do === "marks" && x.items.length === 1));
  await desk.call({ do: "seen", where: "a", here: false, visible: false});
  messages.length = 0;
  await start.call({ do: "forget", session: "a" });
  await desk.call({ do: "seen", where: "a", here: true, visible: true});
  await until(() => messages.some(x => x.do === "past"));
  await block.call({ do: "find" });
  expect(messages.some(x => x.do === "marks" && !x.items.length)).toBeTrue();
});

test("改另一会话的菜单也不能把标题转给原会话，标记原话不进 find",async()=>{
  const {guest}=setup();
  await guest("desk");
  const a=await guest("agent",false,"甲"), b=await guest("agent",false,"乙");
  const menu={block:"table" as const,title:"甲的文字",feed:bars};
  const {block}=await a.call({do:"show",menu});
  await b.call({do:"mark",feed:bars,at:end,text:"乙的标记"});
  await b.call({do:"show",block,menu:{...menu,title:"乙的文字"}});
  const info=JSON.stringify(await a.call({do:"find"}));
  expect(info).not.toContain("乙的标记");
  expect(info).not.toContain("乙的文字");
});

test("接法离线时放回一格、关掉另一格，重连核对两边", async () => {
  const { guest, desk, store } = setup();
  const first = await guest("desk");
  const a = await guest("agent");
  const menu = {block:"chart" as const,title:"图",panes:[{layers:[{as:"candles",feed:bars}]}]};
  const x = await a.call({do:"show", menu});
  const y = await a.call({do:"show", menu});
  const here = (id:string) => (store.blocks("blocks").find(b=>b.id===id)?.menu as {here:boolean}).here;
  desk.place(x.where, false);
  await until(()=>!here(x.block));
  first.close();
  desk.place(x.where, true);
  await desk.close(y.where);
  expect(here(y.block)).toBeTrue();
  await guest("desk");
  await until(()=>here(x.block) && !here(y.block));
});

test("强杀一块，另外七块继续收，界面重连后按原编号和菜单重开",async()=>{
  const {home,guest,messages,fake,kernel,step}=setup();
  const desk=await guest("desk");
  const a=await guest("agent");
  const menu={block:"chart" as const,title:"原图",panes:[{layers:[{as:"candles",feed:bars}]}]};
  const {where,block}=await a.call({do:"show",menu});
  const worker=Bun.spawn([process.execPath,"-e",`
    import {connect} from "./src/door";
    const c=await connect(${JSON.stringify({as:"block",where,block,build:"test"})},{home:${JSON.stringify(home)}});
    await c.call(${JSON.stringify({do:"use",sub:"x",feed:bars,from:end})});
    await c.gone;
  `],{cwd:import.meta.dir+"/../..",stderr:"inherit"});
  try {
    const who=()=>kernel.modules.hub.list()[0]?.who??[];
    for(let i=0;i<7;i++){
      const b=await guest("block",false,"窗"+i);
      await b.call({do:"use",sub:i,feed:bars,from:end});
    }
    await until(()=>who().length===8 && fake.symbols.length===1);
    worker.kill("SIGKILL");
    await worker.exited;
    await until(()=>who().length===7);
    expect(who()).not.toContain(where);
    desk.close();
    messages.length=0;
    step(1000);
    fake.tick();
    await until(()=>new Set(messages.flatMap(x=>x.do==="now"&&x.items.some(y=>y.known===end+1000)?[x.sub]:[])).size===7);
    await guest("desk");
    const b=await guest("block",false,where,block);
    await until(()=>messages.some(x=>x.do==="menu"));
    expect(messages.find(x=>x.do==="menu")?.menu).toEqual(menu);
    await b.call({do:"use",sub:"恢复",feed:bars,from:end});
    await until(()=>messages.some(x=>x.do==="past"&&x.sub==="恢复"&&x.items.at(-1)?.known===end+1000));
    expect(fake.opens).toBe(1);
  } finally {
    if(worker.exitCode===null&&!worker.signalCode)worker.kill();
    await worker.exited;
  }
});

test("只有开始页能改颜色、列许可和收回，已连上的行情也要断",async()=>{
  const asks:string[][]=[];
  const {guest,fake,store,messages}=setup(async a=>{asks.push(a.hosts);return asks.length===1?"no":asks.length===2?"cannot":"yes"});
  store.permit("other","market.test");
  const start=await guest("start"),block=await guest("block");
  const revoke={do:"revoke",name:"fake",host:"market.test"} as const;
  const color={do:"setting",key:"colors",value:"red"} as const;
  for(const c of [block,await guest("agent"),await guest("agent",true),await guest("desk")]){
    for(const ask of [revoke,color,{do:"settings"} as const])
      await expect(c.call(ask)).rejects.toThrow(/无权/);
  }
  expect((await start.call({do:"settings"})).permits).toHaveLength(2);
  await start.call(color);
  await until(()=>messages.some(m=>m.do==="colors"&&m.red));
  await block.call({do:"use",feed:bars,sub:1,from:end-m});
  await until(()=>fake.connected===1);
  await start.call(revoke);
  await until(()=>fake.connected===0);
  expect(store.permits("other")).toHaveLength(1);
  expect(store.permits("fake")).toHaveLength(0);
  const enable={do:"start",name:"fake"} as const;
  await expect((await guest("agent")).call(enable)).rejects.toThrow(/无权/);
  await expect(start.call(enable)).rejects.toThrow(/未批准.*停用/);
  await expect(start.call(enable)).rejects.toThrow(/无法弹出.*停用/);
  expect(store.permits("fake")).toHaveLength(0);
  expect((await start.call({do:"find"})).modules[0]?.live).toBeFalse();
  await start.call(enable);
  expect((await start.call({do:"find"})).modules[0]?.live).toBeTrue();
  await start.call(enable);
  expect(asks).toEqual([["market.test"],["market.test"],["market.test"]]);
});

test("后台继续收，断开接法恢复可见，重连及内核重启重报后台",async()=>{
  const {guest,desk,kernel,store,home,messages,step,fake}=setup();
  const first=await guest("desk");
  const start=await guest("start");
  const {where,block}=await start.call({do:"show",menu:{block:"table",title:"行情",feed:bars}});
  const chart=await guest("block",false,where,block);
  await chart.call({do:"use",sub:"x",feed:bars,from:end-m});
  await until(()=>messages.some(x=>x.do==="state" && x.state.is==="live"));
  const seen=(visible:boolean)=>messages.some(x=>x.do==="seen" && x.here && x.visible===visible);
  desk.place(where,true,false);
  await until(()=>seen(false));
  expect(store.blocks("blocks")[0]?.menu).not.toHaveProperty("visible");
  messages.length=0;
  step(1000);
  fake.tick();
  await until(()=>messages.some(x=>x.do==="now" && x.items.some(r=>r.known===end+1000)));
  first.close();
  await until(()=>seen(true));
  const second=await guest("desk");
  await until(()=>seen(false));
  for (const c of [chart,start,second]) c.close();
  await kernel.close();
  const next=openKernel({home,build:"test",approve:async()=>"no"});
  try {
    messages.length=0;
    const ui=await guest("desk");
    const reader=await guest("block",false,where,block);
    await until(()=>seen(false));
    reader.close();
    ui.close();
  } finally {await next.close();}
});

test("退图只认握手的块，最近两版来回换，只提示其他窗口，停用后不存不推",async()=>{
  const {guest,messages,store}=setup();
  await guest("desk");
  const start=await guest("start");
  const agent=await guest("agent");
  const menu={block:"table" as const,title:"甲",feed:bars};
  const {block,where}=await agent.call({do:"show",menu});
  const self=await guest("block",false,where,block);
  const menus=()=>messages.filter(x=>x.do==="menu");
  await self.call({do:"undo"});
  expect(menus().map(x=>!!x.changed)).toEqual([false]);
  expect((await start.call({do:"find"})).blocks[0]?.version).toBe(1);
  await expect((await guest("block")).call({do:"undo",block} as Ask)).rejects.toThrow(/block/);
  await agent.call({do:"show",block,menu:{...menu,title:"乙"}});
  await until(()=>menus().length===2);
  expect(menus()[1]?.changed).toBeTrue();
  const other=await guest("block",false,where,block);
  await until(()=>menus().length===3);
  for(const title of ["甲","乙"]) {
    messages.length=0;
    await (title==="甲"?self:other).call({do:"undo"});
    await until(()=>menus().length===2);
    expect(menus().map(x=>x.menu.title)).toEqual([title,title]);
    expect(menus().map(x=>!!x.changed).sort()).toEqual([false,true]);
  }
  messages.length=0;
  await start.call({do:"stop",name:"fake"});
  await expect(self.call({do:"undo"})).rejects.toThrow(/启用模块 fake/);
  expect((await start.call({do:"find"})).blocks[0]).toMatchObject({version:4,menu:{title:"乙"}});
  expect(store.previous(block)).toEqual(menu);
  expect(menus()).toHaveLength(0);
});
