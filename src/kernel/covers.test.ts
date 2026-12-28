import { afterEach, expect, test } from "bun:test";
import type { Item, Span } from "../base";
import type { Listener } from "./messages";
import { book, cleanup, end, m, manifest, sink, start, until } from "./hub.fixture";

afterEach(cleanup);
const feed = { module: "fake", output: "trades", params: { symbol: "A" } };
const row = (at:number):Item => ({at,known:at,id:String(at),v:{price:10,size:1,side:"buy"}});

function market(past: boolean | "recent" = false) {
  const env = start(true);
  const spec = structuredClone(manifest);
  spec.gives.trades!.past = past;
  function version() {
    const src = env.install(spec);
    let wire!:Listener;
    src.follow = (_, on) => { wire = on; return {stop(){}} };
    const calls:Span[]=[];
    const rows:Item[]=[];
    src.past = async (_,span) => {
      calls.push(span);
      return {items:rows.filter(x=>x.at>=span[0] && x.at<span[1]),bad:[]};
    };
    return {src,rows,calls,get wire(){return wire}};
  }
  const v = version();
  const log = sink();
  env.hub.use("图",feed,end,log);
  v.wire.up();
  return { ...env,v,version,log,live:()=>until(()=>log.states.at(-1)?.is==="live") };
}

test("安静一小时，断开只退最后心跳的一秒，重连不补睡眠", async()=>{
  const {v,step,store,hub,live}=market();
  await live();
  for(let i=1;i<=180;i++){ step(20000); v.wire.heard?.(end+i*20000); }
  const last=end+60*m;
  expect((await hub.query("查",feed,[end,last])).covers).toEqual([[end,last]]);
  step(60*m);
  v.wire.down("断线",last+60*m);
  expect(store.covers(feed)).toEqual([[end,last-1000]]);
  v.wire.up();
  await live();
  step(5000);
  v.wire.heard?.(last+60*m+5000);
  expect(store.gaps(feed,[end,last+60*m+5000])).toEqual([[last-1000,last+60*m]]);
});

test("一万笔，换版等首条，收起新版、退回和停用",async()=>{
  const {v,version,store,hub,live,step,select}=market();
  await live();
  for(let i=1;i<=10000;i++){
    step(10);
    v.wire.items([row(end+i*10)]);
    v.wire.heard?.(end+i*10);
  }
  expect(store.covers(feed)).toEqual([[end,end+100000]]);
  const next=version();
  hub.changed("fake");
  next.wire.up();
  step(5000);
  next.wire.items([row(end+105000)]);
  await live();
  step(5000);
  next.wire.heard?.(end+110000);
  expect(store.covers(feed)).toEqual([[end,end+99000],[end+100000,end+110000]]);
  store.hide("fake",next.src.version.n);
  expect(store.covers(feed)).toEqual([[end,end+99000]]);
  select(v.src);
  hub.changed("fake");
  v.wire.up();
  await live();
  step(5000);
  v.wire.heard?.(end+115000);
  hub.close();
  expect(store.covers(feed).at(-1)).toEqual([end+110000,end+114000]);
});

test("共用连接，只有文字心跳也能推进逐笔和一直收的盘口",async()=>{
  const {hub,store,fake,step}=start(true);
  hub.always(book,true);
  hub.use("图",feed,end,sink());
  await until(()=>fake.symbols.length===2 && !!store.read(book,[end,end+1]).length);
  step(3000);
  fake.send("pong");
  await until(()=>store.covers(feed).length>0);
  expect(fake.opens).toBe(1);
  expect(store.covers(book)).toEqual([[end,end+3000]]);
  hub.always(book,false);
  step(3000);
  fake.send("pong");
  await until(()=>store.covers(feed)[0]?.[1]===end+6000);
  expect(store.covers(book)).toEqual([[end,end+2000]]);
});

test("轮询空批也按所问记，失败的一问不记",async()=>{
  const {hub,install,step,store}=start(true);
  const spec=structuredClone(manifest);
  spec.gives.trades!.live={every:m};
  install(spec,'let n=0;return {history(){if(++n===2)throw Error("失败");return []}}');
  hub.use("图",feed,end,sink());
  await until(()=>hub.list()[0]?.state.is==="live");
  expect(store.covers(feed)).toEqual([[end-2*m,end+1]]);
  step(m);
  await until(()=>hub.list()[0]?.state.is==="down");
  expect(store.covers(feed)).toEqual([[end-2*m,end+1]]);
});

for (const past of [true,"recent"] as const) test("抽样漏报补入，停信本版，新版恢复 "+past,async()=>{
  const {v,version,live,step,store,hub}=market(past);
  await live();
  v.rows.push(row(end+m),row(end+2*m),row(end+3*m));
  v.wire.items([v.rows[0]!,v.rows[2]!]);
  step(10*m);
  v.wire.heard?.(end+10*m);
  await until(()=>store.read(feed,[end,end+10*m]).length===3);
  if(past==="recent") expect(store.covers(feed)).toEqual([[end+m,end+10*m-1000]]);
  expect(store.events().some(e=>/漏.*1.*定时.*频道/.test(e.action))).toBeTrue();
  step(m);
  v.wire.heard?.(end+11*m);
  expect(store.gaps(feed,[end+10*m,end+11*m])).toEqual([[end+10*m,end+11*m]]);
  const next=version();
  hub.changed("fake");
  next.wire.up();
  next.wire.items([row(end+11*m)]);
  await live();
  step(m);
  next.wire.heard?.(end+12*m);
  expect(store.gaps(feed,[end+11*m,end+12*m])).toEqual([]);
});

test("核对失败下小时再问，实时多给、边界差异都不报漏",async()=>{
  const {v,live,step,store}=market(true);
  await live();
  const past=v.src.past;
  let asks=0;
  v.src.past=async(...args)=>{if(++asks===1)throw Error("HTTP 503");return past(...args)};
  step(10*m);
  v.wire.heard?.(end+10*m);
  await until(()=>asks===1);
  v.rows.push(row(end+60*m),row(end+65*m),row(end+70*m-1));
  v.wire.items([row(end+64*m),row(end+65*m)]);
  step(60*m);
  v.wire.heard?.(end+70*m);
  await until(()=>asks===2);
  step(m);
  v.wire.heard?.(end+71*m);
  expect(store.events()).toEqual([]);
  expect(store.gaps(feed,[end,end+71*m])).toEqual([]);
});

test("核对在途停用不补存，重启后 find 和 draft 仍有漏报，恢复收听不再推断",async()=>{
  const {openModules}=await import("./modules");
  const {openNet}=await import("../net");
  const {store}=start(true), net=openNet();
  const spec=structuredClone(manifest);
  spec.gives.trades!.past=true;
  store.activate("fake",store.saveVersion({manifest:spec,code:"",checks:[],author:"测试"}));
  let t=end;
  function open(){
    const mods=openModules({store,net,now:()=>t,approve:async()=>"no"});
    const src=mods.source("fake")!;
    let wire!:Listener;
    src.follow=(_,on)=>{wire=on;return {stop(){}}};
    mods.hub.use("图",feed,t,sink());
    wire.up();
    return {mods,src,wire};
  }
  const one=open();
  try{
    await until(()=>one.mods.hub.list()[0]?.state.is==="live");
    one.src.past=async()=>({items:[row(end+m)],bad:[]});
    t+=10*m;
    one.wire.heard?.(t);
    await until(()=>!!one.mods.list()[0]?.errors.length);
    expect(one.mods.draft("fake")?.errors[0]).toContain("漏了 1 条");
  }finally{await one.mods.close()}
  const two=open();
  try{
    expect(two.mods.list()[0]?.errors[0]).toContain("漏了 1 条");
    await until(()=>two.mods.hub.list()[0]?.state.is==="live");
    const pending=Promise.withResolvers<{items:Item[];bad:string[]}>();
    let asked=false;
    two.src.past=()=>{asked=true;return pending.promise};
    t+=10*m;
    two.wire.heard?.(t);
    await until(()=>asked);
    expect(store.gaps(feed,[t-m,t])).toEqual([[t-m,t]]);
    two.mods.stop("人","fake");
    pending.resolve({items:[row(t-m)],bad:[]});
    await Bun.sleep(5);
    expect(store.read(feed,[t-m,t])).toEqual([]);
  }finally{await two.mods.close();net.close()}
});
