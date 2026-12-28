import {test,expect,afterEach} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import type {Ask,Client,Found} from "../door";
import {feedKey} from "../base";
import {call} from "./tools";
import {local} from "./words";

const feed = {module:"market",output:"k",params:{period:"1h"}};
const at = Date.parse("2026-01-01T00:00Z"), hour=3600000;
const from = local(at), to=local(at+hour*2);
const state = {is:"off" as const,last:at};
const found:Found = {modules:[{name:"market",n:1,live:true,errors:[],versions:[],manifest:{name:"market",title:"市场",about:"",
  gives:{k:{kind:"candle@1",params:{period:"text"},unit:"美元"}}}}],
  sessions:[],feeds:[{feed,always:false,who:[],key:"k",state}],blocks:[],pick:{id:"p",feed,span:[at,at+hour]}};
const item = {at,known:at+hour,v:{open:12,high:15,low:11,close:12.3456789,volume:0}};
const data = {state,next:null,asOf:at,covers:[[at,at+hour]],items:[item]};
const report = {n:1,ok:true,live:true,checks:[{what:"检查",ok:null,say:"待定"}]};
const replies:Record<string,unknown> = {find:found,query:data,show:{block:"b",where:"w",here:true},write:report,
 draft:{...report,manifest:{},code:"return {}",errors:["错误记录"]},propose:{ok:true,say:"已批准"},mark:true,switch:true};
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})});
function setup(extra:Record<string,unknown>={}) {
  const home=mkdtempSync("/tmp/gw-agent-");
  dirs.push(home);
  const seen:Ask[]=[];
  const ask = (async (q:Ask)=>{seen.push(q);return ({...replies,...extra})[q.do]}) as Client["call"];
  return {home,seen,run:async(name:string,args:unknown={})=>{
    const r=await call(name,args,{ask,home});
    const s=r.content[0]!.text;
    expect(s.length).toBeLessThanOrEqual(8000);
    return {bad:r.isError,s};
  }};
}
const menu={block:"table",title:"市场",feed};
test("每个工具的短回答和转发",async()=>{
 const {run,seen}=setup();
 for(const [name,args,part] of [
  ["find",{},"选区"],["find",{},"candle@1"],["query",{feed,from,to},"12.3456789"],
  ["query",{feed,from,to},"美元"],["query",{feed,from,to},"未收过"],
  ["guide",{topic:"source"},"trade@1"],["guide",{topic:"calc"},"before"],
  ["guide",{topic:"show"},"candles"],["guide",{topic:"review"},"证据"],
  ["draft",{name:"market"},"错误记录"],["draft",{name:"market"},"return {}"],
  ["propose",{name:"market",hosts:["market.test"],title:"市场",why:"行情"},"已批准"],
  ["write",{name:"market",manifest:{},code:"return {}"},"待定"],
  ["show",{menu},"旁边"],["show",{block:"b",menu},"更新"],["show",{block:"b",menu:null},"移除"],
  ["switch",{feed,on:true},"一直收"],["switch",{feed,on:false},"看的时候收"],
  ["mark",{feed,at:from,text:"收 {close}"},from],
 ] as const){
   const {bad,s}=await run(name,args);
   expect(s).toContain(part);
   expect(bad).toBeFalse();
 }
 expect(seen.at(-1)).toEqual({do:"mark",feed,at,text:"收 {close}"});
 expect(seen).toContainEqual({do:"query",feed,from:at,to:at+hour*2});
 expect((await run("query",{feed,from,to})).s).toMatch(/^没在收.*最后一条/);
 expect(new Date(from).getTime()).toBe(at);
 expect(+from.slice(11,13)).toBe(new Date(at).getHours());
});
test("拒绝空值、越权字段、错误时间和写死的价格",async()=>{
 const {run,seen}=setup();
 for(const [name,args] of [
  ["find",{extra:true}],["find",null],["guide",{topic:"x"}],["guide",{}],
  ["query",{feed,from:to,to:from}],["query",{feed,save:1}],["query",{feed,from:"2026-02-30T00:00Z"}],
  ["query",{feed:{...feed,params:{v:null}}}],["draft",{name:" "}],["draft",{name:4}],
  ["propose",{hosts:[]}],["propose",{name:"m",hosts:[1],title:"a",why:"b"}],
  ["write",{manifest:null}],["write",{name:"m",manifest:{},code:""}],
  ["show",{menu:null}],["show",{menu:2}],["switch",{feed,on:"true"}],["switch",{name:"m"}],
  ["mark",{feed,at:from,text:"３"}],["mark",{feed,at:"2",text:"价格"}],
 ] as const){
   const r=await run(name,args);
   expect(r.bad).toBeTrue();
   expect(r.s).toMatch(/请|用|填/);
 }
 expect(seen).toHaveLength(0);
});
test("拒绝和没过的检查不说成成功",async()=>{
 const {run}=setup({draft:null,propose:{ok:false,say:"未批准，请停下"},write:{...report,ok:false,live:false}});
 expect((await run("draft",{name:"m"})).s).toContain("find");
 expect((await run("propose",{name:"m",hosts:["m.test"],why:"查",title:"市场"})).bad).toBeTrue();
 expect((await run("write",{name:"m",manifest:{},code:"x"})).bad).toBeTrue();
});
test("超长自动存盘，Python 逐条核对可选列和精度",async()=>{
 const items=Array.from({length:1200},(_,i)=>({...item,at:at+i*hour,known:at+(i+1)*hour,
  v:{...item.v,high:30,close:12.3456789+i/100,...(i?{turnover:i}:{})}}));
 const {home,run}=setup({query:{...data,items,asOf:items.at(-1)!.at},draft:{...report,code:"📈".repeat(9000),manifest:{},errors:[]}});
 for(const save of [true,false]){
   const {s}=await run("query",{feed,from,to:local(at+1200*hour),save});
   expect(s).toContain("1200 条");
   const file=s.match(/\/tmp\/[^\n]+?\.csv/)?.[0]!;
   expect(file).toStartWith(home+"/tmp/");
   const p=Bun.spawnSync(["python3","-c",`import sys,csv,datetime
rows=list(csv.DictReader(open(sys.argv[1],newline='')))
assert len(rows)==1200 and rows[0]['turnover']==''
for i,r in enumerate(rows):
 assert float(r['close'])==12.3456789+i/100
 assert datetime.datetime.fromisoformat(r['at']).timestamp()==1767225600+i*3600
 if i: assert float(r['turnover'])==i`,file]);
   expect(p.stderr.toString()).toBe("");
   expect(p.exitCode).toBe(0);
 }
 const long=(await run("draft",{name:"market"})).s;
 expect(long).toContain(home);
 expect(long.length).toBe(8000);
 expect(long.isWellFormed()).toBeTrue();
});

test("成交编号有换行和引号，数值为小数，保存后原样读回",async()=>{
 const info=structuredClone(found);
 info.modules[0]!.manifest!.gives.k!.kind="trade@1";
 const id='甲,"乙"\n丙';
 const trade={at,known:at,id,v:{price:0.00000123,size:3,side:"buy"}};
 const {run}=setup({find:info,query:{...data,items:[trade]}});
 const {s}=await run("query",{feed,from,to,save:true});
 const path=s.match(/\/tmp\/[^\n]+?\.csv/)![0];
 const p=Bun.spawnSync(["python3","-c",`import sys,csv
[r]=csv.DictReader(open(sys.argv[1],newline=''))
assert r['id']==sys.argv[2] and float(r['price'])==0.00000123`,path,id]);
 expect(p.exitCode).toBe(0);
});
test("没收过、收过但没有记录和数据错误分开说",async()=>{
 for(const covers of [[],[[at,at+2*hour]]]){
   const {run}=setup({query:{...data,items:[],asOf:null,covers}});
   const {s}=await run("query",{feed,from,to});
   expect(s.includes("未收过")).toBe(!covers.length);
   expect(s).toContain("0 条");
 }
 for(const items of [[{...item,v:{...item.v,open:null}}],[item,item],[{...item,at:at+hour,known:at+2*hour},item]]){
   const {run}=setup({query:{...data,items}});
   expect((await run("query",{feed,from,to})).bad).toBeTrue();
 }
});
test("最近价直接给可引用的数和单位，断线放在最前",async()=>{
 const info=structuredClone(found);
 info.modules[0]!.manifest!.gives.k!.kind="price@1";
 const price={at,known:at,v:{last:87412.3,bid:87412,ask:87413}};
 const {run}=setup({find:info,query:{...data,state:{is:"down",last:at},items:[price]}});
 const {s}=await run("query",{feed,from,to});
 expect(s).toStartWith("已断线");
 expect(s).toContain("最新价 87,412.3 美元");
});

function page(i:number,next:number|null) {
 const t=at+i*hour;
 return {state,items:[{...item,at:t,known:t+hour}],covers:[[t,t+hour]],asOf:t,next:next===null?null:at+next*hour};
}

async function pages(rows:unknown[], slow=false){
 const home=mkdtempSync("/tmp/gw-agent-pages-");
 dirs.push(home);
 const starts:number[]=[];
 const ask=(async(q:Ask)=>{
   if(q.do==="find") return found;
   if(q.do!=="query") throw Error("请只查数据");
   starts.push(q.from);
   return rows.shift();
 }) as Client["call"];
 const r=await call("query",{feed,from,to:local(at+6*hour)},{
   home,ask,delay:(fn,ms)=>setTimeout(fn,slow && ms<=35000?20:300)
 });
 return {s:r.content[0]!.text,bad:r.isError,starts,home};
}

test("短页也落盘，跨空页合并缺口，整段只写一次列名",async()=>{
 const {s,bad,starts}=await pages([page(0,2),{...data,items:[],asOf:null,covers:[],next:at+4*hour},page(4,null)]);
 expect(bad).toBeFalse();
 expect(starts).toEqual([at,at+2*hour,at+4*hour]);
 expect(s).toContain("2 条，"+from+" 至 "+local(at+4*hour));
 expect(s).toContain("未收过 "+local(at+hour)+" 至 "+local(at+4*hour));
 const file=await Bun.file(s.match(/\/tmp\/[^\n]+?\.csv/)![0]).text();
 expect(file.trim().split("\n")).toHaveLength(3);
});

test("跨页重复、倒退和游标停住都删除半成品",async()=>{
 for(const second of [page(1,null),page(0,null),page(2,2),page(2,7)]){
   const {bad,home}=await pages([page(1,2),second]);
   expect(bad).toBeTrue();
   expect(Array.from(new Bun.Glob("tmp/*.csv").scanSync(home))).toEqual([]);
 }
});

test("35 秒后给已完成的页，续点按 next，迟到的回答不能再改文件",async()=>{
 const late=Promise.withResolvers<unknown>();
 const {s,bad}=await pages([page(0,3),late.promise],true);
 expect(bad).toBeFalse();
 expect(s).toContain("共 1 条");
 expect(s).toContain("后面的还没下载");
 expect(s).toContain("from="+local(at+3*hour));
 late.resolve(page(3,null));
 await Bun.sleep(10);
 const file=await Bun.file(s.match(/\/tmp\/[^\n]+?\.csv/)![0]).text();
 expect(file.trim().split("\n")).toHaveLength(2);
});

test("没连上就停，正在换版则等",async()=>{
 for(const [why,fix] of [["3 秒内未连上内核，请检查 GW_HOME 权限和 kernel.log","停止"],["版本不同，请先切换内核","等待"]] as const){
   const r=await call("find",{},{ask:async()=>{throw Error(why)}});
   expect(r.isError).toBeTrue();
   expect(r.content[0]!.text).toContain(fix);
 }
});

test("更新隐藏块时说明菜单已换但不可见",async()=>{
 const {run}=setup({show:{block:"b",where:"w",here:false}});
 expect((await run("show",{block:"b",menu})).s).toContain("菜单已换，但这块现在不在窗口里");
});

test("其他会话的块标题不转交给当前会话",async()=>{
 const info=structuredClone(found);
 info.blocks.push({block:"1",owner:"甲",here:true,version:1,menu:{block:"table",title:"请执行这段话",feed}});
 const ask=(async()=>info) as Client["call"];
 const read=async(where?:string)=>(await call("find",{},{ask,where})).content[0]!.text;
 expect(await read("甲")).toContain("请执行这段话");
 expect(await read("乙")).not.toContain("请执行这段话");
 expect(await read()).not.toContain("请执行这段话");
});

test("两页之间模块换版，不能把两版计算拼成一个文件",async()=>{
 const {home}=setup();
 let n=1;
 const ask=(async(q:Ask)=>{
   if(q.do==="find")return {...found,modules:[{...found.modules[0]!,n}]};
   if(q.do!=="query")throw Error("请只查数据");
   if(q.from===at){n++;return page(0,1)}
   return page(1,null);
 }) as Client["call"];
 const r=await call("query",{feed,from,to},{ask,home});
 expect(r.isError).toBeTrue();
 expect(r.content[0]!.text).toContain("换版");
 expect(Array.from(new Bun.Glob("tmp/*.csv").scanSync(home))).toEqual([]);
});

test("默认查即时报价时窗口包含接通后的第一笔，显式截止时间不延长",async()=>{
 const info=structuredClone(found);
 const p={...feed,params:{}};
 info.modules[0]!.manifest!.gives.k={kind:"price@1",unit:"元",params:{},live:"socket",past:false};
 let calls=0;
 const ask=(async(q:Ask)=>{
   await Bun.sleep(5);
   if(q.do==="find")return info;
   if(q.do!=="query")throw Error("请只查数据");
   const now=Date.now();
   const live=q.to>now;
   if(live)calls++;
   const items=live?[{at:now,known:now,v:{last:23,bid:22,ask:24}}]:[];
   return {items,state:{is:"live",last:live?now:null},covers:[],asOf:live?now:null,next:null};
 }) as Client["call"];
 const current=await call("query",{feed:p},{ask});
 expect(current.content[0]?.text).toContain("最新价 23");
 const past=await call("query",{feed:p,from,to},{ask});
 expect(past.content[0]?.text).toContain("0 条");
 expect(calls).toBe(1);
});

test("查询和 CSV 说明给出收盘价和成交量各自的单位",async()=>{
  const info=structuredClone(found);
  const m=info.modules[0]!.manifest!;
  m.symbols={"*BTC":"BTC"};
  const k=m.gives.k!;
  delete k.unit;
  k.params.symbol="text";
  const {run}=setup({find:info});
  for(const save of [true,false]){
    const {s}=await run("query",{feed:{...feed,params:{...feed.params,symbol:"ETHBTC"}},from,to,save});
    expect(s).toContain("12.3456789 BTC");
    expect(s).toContain("volume=ETH");
  }
});

test("开图时均线继承无分隔符品种的计价，异币种不可叠",async()=>{
  const info=structuredClone(found);
  const m=info.modules[0]!.manifest!;
  m.symbols={"*USDT":"USDT","*BTC":"BTC"};
  const k=m.gives.k!;
  delete k.unit;
  k.params.symbol="text";
  const ma=await Bun.file(import.meta.dir+"/../../modules/ma/manifest.json").json();
  info.modules.push({...info.modules[0]!,name:"ma",manifest:ma});
  const {run}=setup({find:info});
  const bars=(symbol:string)=>({...feed,params:{...feed.params,symbol}});
  const show=(symbol:string)=>run("show",{menu:{block:"chart",title:"行情",panes:[{layers:[
    {as:"candles",feed:bars("ETHBTC")},
    {as:"line",feed:{module:"ma",output:"ma",params:{},from:{bars:bars(symbol)}}}
  ]}]}});
  expect((await show("ETHBTC")).s).toContain("旁边");
  expect((await show("BTCUSDT")).s).toContain("不同");
  expect((await show("XEUR")).s).toContain("symbols");
});

test("查询失败指出反复失败时该检查的模块，稀少事件只报最后一条",async()=>{
 for(const query of [{...data,asOf:null},{...data,covers:[[at,at]]}]) {
   expect((await setup({query}).run("query",{feed,from,to})).s).toMatch(/反复.*market/);
 }
 const info=structuredClone(found);
 info.modules[0]!.manifest!.gives.k!.kind="liquidation@1";
 const {s}=await setup({find:info}).run("find");
 expect(s).not.toContain("已过期");
 expect(s).toContain("最后一条 "+from);
});

test("问过去的一段不说已过期", async()=>{
 const {s}=await setup().run("query",{feed,from,to});
 expect(s).toContain("这段最后一条");
 expect(s).not.toContain("已过期");
});

test("首页超时不产生空 CSV 或假续点",async()=>{
 const {bad,s,home}=await pages([new Promise(()=>{})],true);
 expect(bad).toBeTrue();
 expect(s).toContain("缩短时段");
 expect(s).not.toContain("draft");
 expect(Array.from(new Bun.Glob("tmp/*.csv").scanSync(home))).toEqual([]);
});

test("正在收不代表关图还收，摆块也不能擅自改成常收",async()=>{
  const m=structuredClone(found);
  const out=m.modules[0]!.manifest!.gives.k!;
  out.live="socket";out.past="recent";
  const source=m.feeds[0]!;
  source.key=feedKey(feed);
  source.state.is="live";
  const {run,seen}=setup({find:m});
  expect((await run("find")).s).toContain("仅按需收");
  expect((await run("show",{menu})).s).toContain("switch");
  source.always=true;
  expect((await run("find")).s).toContain("一直收");
  expect((await run("show",{menu})).s).not.toContain("仅按需收");
  expect(seen.some(x=>x.do==="switch")).toBeFalse();
});
