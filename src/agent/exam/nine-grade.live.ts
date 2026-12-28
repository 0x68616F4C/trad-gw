import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {isDeepStrictEqual} from "node:util";
import {openKernel} from "../../kernel";
import {openStore} from "../../store";
import {openNet,type On,type Say} from "../../net";
import {units} from "../../kinds";
import {cleanParams,type Manifest,type Feed,type Item} from "../../base";
import {row} from "../../door";
import manual from "../../../modules/okx/manifest.json";
import code from "../../../modules/okx/module.js" with {type:"text"};
import {initial,other} from "./nine-seed";
import {direct,range,unpack,minuteCloses,trades} from "./nine-direct.live";
import {diff,subset} from "./nine-check";

const ref:Manifest={...manual as Manifest,name:"hand"};
const kinds:Record<string,string>={bybit:"candle@1",hyper:"book@1",fear:"value@1"};
function pick(key:string,m:Manifest):Feed{
  const kind=kinds[key]??ref.gives[key]!.kind;
  const choices=Object.entries(m.gives).filter(([,v])=>v.kind===kind);
  const entry=m===ref?choices.find(([name])=>name===key):choices.find(([,v])=>v.try?.period==="1h")??choices[0];
  if(!entry)throw Error("缺少 "+kind+" 产出，请检查题意");
  const [output,o]=entry;
  const params={...o.try};
  if(key==="candle"){
    if(o.params.symbol)params.symbol="BTC-USDT";
    if(o.params.period)params.period="1h";
  }
  return {module:m.name,output,params:cleanParams(o.params,params)};
}
function subscription(s:Say){
  try{
    const args=row(JSON.parse(s.join??"{}")).args;
    if(Array.isArray(args)&&args.length===1)return args[0] as unknown;
  }catch{/* 不认识的订阅走独立连接 */ }
}
function watch(key:string){
  const net=openNet(),join=net.join;
  const packets:string[]=[],oracle:Item[]=[],errors:string[]=[],joins:Say[]=[];
  let mirror:On|undefined,hand:Say|undefined,shared=false;
  let frozen=false,drop=false,skipped=false,again=0,snapshot=false,recovered=false;
  const http=net.http;
  net.http=async(g,a)=>{
    const r=await http(g,a);
    if(key==="hyper"&&r.status===200&&row(JSON.parse(a.body??"{}")).type==="l2Book"){
      const data:unknown=JSON.parse(r.body);
      oracle.push(...unpack(key,JSON.stringify({channel:"l2Book",data})));
    }
    return r;
  };
  net.join=(g,s,on)=>{
    if(g.module.startsWith("control@"))return join(g,s,on);
    const mine=!g.module.startsWith("hand@");
    joins.push(s);
    // 同频道只订一次，让两份沙箱独立处理完全相同的原文。
    if(!mine){hand=s;mirror=on;return {leave(){},again(){errors.push("手写模块要求重订")}}}
    shared=!!hand&&s.url===hand.url&&!!subscription(hand)&&isDeepStrictEqual(subscription(hand),subscription(s));
    const peer=shared?mirror:undefined;
    const sub=join(g,s,{
      up(l,e){peer?.up(l,e);on.up(l,e)},
      down(l,w,t){peer?.down(l,w,t);on.down(l,w,t)},
      text(l,e,t){
        if(frozen)return;
        peer?.text(l,e,t);
        try{
          if(key==="liquidation")packets.push(t);
          if(key==="hyper"||key==="bybit")oracle.push(...unpack(key,t));
          if(drop&&t.startsWith("{")){
            const m=row(JSON.parse(t));
            if(!skipped&&m.action==="update"&&Array.isArray(m.data)){
              const d=row(m.data[0]);
              if(d.seqId!==d.prevSeqId){skipped=true;return}
            }
            if(again&&m.action==="snapshot")snapshot=true;
          }
        }catch(e){errors.push(String(e))}
        on.text(l,e,t);
      }
    });
    return {...sub,again(){if(drop)again++;sub.again()}};
  };
  return {net,oracle,packets,errors,joins,mirror(){
    // 两份订阅不同（如聚合成交和逐笔），各自接收，对齐共同时间窗。
    if(!shared&&mirror&&hand)join({module:"hand",allowed:new Set(["ws.okx.com"]),goes:ref.goes!},hand,mirror);
    return shared;
  },freeze(){frozen=true},received(){if(snapshot)recovered=true},lose(){drop=true},gap(){return {skipped,again,snapshot,recovered}}};
}
type Kernel=ReturnType<typeof openKernel>;
function collect(k:Kernel,f:Feed,errors:string[],receive?:()=>void){
  const src=k.modules.source(f.module)!;
  const items:Item[]=[];
  const sub=src.follow(f,{items(xs){items.push(...xs);receive?.()},up(){},bad(w){errors.push(w)},down(w){errors.push(w)}});
  return {src,items,sub};
}
const unique=(xs:Item[])=>strip([...new Map(xs.map(x=>[x.at+"-"+x.id,x])).values()]);
const strip=(xs:Item[])=>xs.map(({id,...x})=>x);
async function grade(k:Kernel,w:ReturnType<typeof watch>,key:string,m:Manifest,path:string,signal:AbortSignal){
  const a=!kinds[key],feed=pick(key,m),measure=units(feed,()=>m);
  const f=a?pick(key,ref):undefined;
  const errors=w.errors,hand=f&&collect(k,f,errors);
  const socket=m.gives[feed.output]!.live==="socket";
  if(f&&ref.gives[key]?.live==="socket")for(let i=0;!w.joins.length&&i<100;i++)await Bun.sleep(20);
  const mine=collect(k,feed,errors,w.received);
  const needed=f&&ref.gives[key]?.live==="socket"?2:1;
  if(socket)for(let i=0;w.joins.length<needed&&i<100;i++)await Bun.sleep(20);
  const shared=w.mirror();
  const span=range(key,Date.now());
  const rare=key==="liquidation";
  const clean=(xs:Item[])=>rare?strip(xs):xs;
  const history=async()=>{
    if(!["fear","bybit","candle","funding","longShortRatio","flow","liquidation"].includes(key))return;
    const raw=key==="candle"?undefined:await direct(key,span);
    // 近期接口没有完整历史的承诺，按本次官网能给出的起点比，避免追问数天前的记录。
    if(rare&&raw?.length)span[0]=raw[0]!.at;
    await Bun.sleep(450);
    const their=hand&&f?await hand.src.past(f,span):undefined;
    await Bun.sleep(450);
    const ours=await mine.src.past(feed,span);
    errors.push(...ours.bad,...their?.bad??[]);
    const refRows=clean(raw??their!.items);
    writeFileSync(path+".past.json",JSON.stringify({raw,their,ours}));
    return {...diff(refRows,clean(ours.items)),hand:their&&diff(refRows,clean(their.items))};
  };
  const past=history().catch(e=>{errors.push(String(e));return undefined});
  for(let i=0;i<100&&socket&&!rare&&!mine.items.length&&!signal.aborted;i++)await Bun.sleep(100);
  const start=Date.now(),duration=a?60000:key==="fear"?3000:15000;
  while(Date.now()-start<duration&&!signal.aborted)await Bun.sleep(100);
  const ms=Date.now()-start;
  if(socket&&key!=="book"&&!rare){w.freeze();await Bun.sleep(150)}
  const got=clean(mine.items.slice()),want=clean(hand?.items.slice()??w.oracle.slice());
  writeFileSync(path+".stream.json",JSON.stringify({want,got,ms,start,packets:w.packets}));
  const hist=await past;
  let stream;
  if(rare){
    // 最近窗口会重复，同一毫秒同价同量也可能真有两笔，用最后一批官网记录逐条核对。
    const end=start+ms;
    const live=m.gives[feed.output]!.live;
    await Bun.sleep(2500+(typeof live==="object"?Math.min(live.every,30000):0));
    const raw=await direct(key,[start,end]);
    const between=(x:Item)=>x.at>=start&&x.at<end;
    writeFileSync(path+".events.json",JSON.stringify({raw,start,end,packets:w.packets}));
    stream=diff(raw,(socket?strip(mine.items):unique(mine.items)).filter(between));
  }else if(!socket&&key!=="hyper"){
    const xs=[...want];
    if(key==="fear"||["funding","flow","longShortRatio"].includes(key)){
      const to=Date.now();
      xs.push(...await direct(key,range(key,to)));
    }
    stream=subset(xs,got);
  }else if(a&&!shared){
    const from=Math.max(got[0]?.at??0,want[0]?.at??0),to=Math.min(got.at(-1)?.at??0,want.at(-1)?.at??0);
    const keep=(x:Item)=>x.at>=from&&x.at<=to;
    stream=diff(want.filter(keep),got.filter(keep));
  }else stream=diff(want,got);
  if(key==="book"){
    w.lose();
    for(let i=0;i<120&&!w.gap().recovered&&!signal.aborted;i++)await Bun.sleep(100);
  }
  mine.sub.stop();hand?.sub.stop();
  let sequence;
  if(key==="trade"&&got.length){
    const rows=await trades(got);
    sequence=diff(rows,got);
    if(sequence.bad){
      const fetched=await mine.src.past(feed,[rows[0]!.at,rows.at(-1)!.at+1]);
      const ids=new Set(rows.map(x=>x.id));
      writeFileSync(path+".repair.json",JSON.stringify({rows,fetched,repaired:diff(rows,fetched.items.filter(x=>ids.has(x.id)))}));
    }
  }
  return {feed,measure,sequence,expected:f&&units(f,()=>ref),hist,ms,stream,shared,joins:w.joins,gap:key==="book"?w.gap():undefined,
    errors:errors.slice(0,6),received:[want.length,got.length]};
}
// 用刚通过的原稿再交接一次，让短会话也有收盘前后的证据。
async function crossing(k:Kernel,m:Manifest,source:string,checks:unknown,signal:AbortSignal){
  const name="control",seed=initial(),s=k.store;
  for(const h of s.permits(m.name))s.permit(name,h.host);
  s.activate(name,s.saveVersion({...seed,manifest:{...seed.manifest,name},author:"user",checks:[]}));
  const n=s.saveVersion({manifest:{...m,name},code:source,author:"ai",checks});
  const items:Item[]=[],states:string[]=[];
  let open=false;
  const accept=(xs:Item[])=>{
    for(const x of xs)if(x.final===false)open=true;else items.push(x);
  };
  const sub=k.modules.hub.use("control",{...other,module:name},Date.now()-180000,{
    past:accept,now:accept,state(s){states.push(s.is)}
  });
  try{
    const until=Date.now()+20000;
    while(!signal.aborted&&Date.now()<until&&(!open||!items.length))await Bun.sleep(100);
    const at=Date.now(),edge=Math.floor(at/60000)*60000;
    k.modules.rollback("user",name,n);
    while(!signal.aborted&&Date.now()<edge+80000&&(!items.some(x=>x.at===edge)||states.filter(x=>x==="live").length<2))await Bun.sleep(100);
    await Bun.sleep(2500);
    const pick=(x:Item)=>x.at===edge||x.at===edge-60000;
    const want=(await minuteCloses()).filter(pick);
    const got=[...new Map(items.filter(pick).map(x=>[x.at,x])).values()];
    return {at,states,want,items:got,...diff(want,got)};
  }finally{sub.drop()}
}
export async function verify(path:string,key:string,m:Manifest,source:string,allowed:string[],signal:AbortSignal,checks:unknown){
  if(process.env.GW_LIVE!=="1")throw Error("请设 GW_LIVE=1 再对账");
  const home=mkdtempSync("/tmp/gw-compare-"),w=watch(key);
  let k:Kernel|undefined;
  try{
    const s=openStore(home+"/store.db");
    function add(manifest:Manifest,code:string,hosts:string[]){
      s.activate(manifest.name,s.saveVersion({manifest,code,author:"user",checks:[]}));
      for(const h of hosts)s.permit(manifest.name,h);
    }
    try{
      add(m,source,allowed);
      if(!kinds[key])add(ref,code,["www.okx.com","ws.okx.com"]);
    }finally{s.close()}
    k=openKernel({home,net:w.net,build:"dev",approve:async()=>"no"});
    const [score,cross]=await Promise.all([grade(k,w,key,m,path,signal),
      kinds[key]?undefined:crossing(k,m,source,checks,signal).catch(e=>({error:String(e)}))]);
    const result={...score,cross};
    writeFileSync(path+".grade.json",JSON.stringify(result));
    return result;
  }finally{await k?.close();w.net.close();rmSync(home,{recursive:true,force:true})}
}
