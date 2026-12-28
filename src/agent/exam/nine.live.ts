import {mkdtempSync,rmSync,writeFileSync,readFileSync} from "node:fs";
import {openNet} from "../../net";
import {openKernel} from "../../kernel";
import {connect,gatewayArgv,row} from "../../door";
import {fakeDesk} from "../../desk";
import {launch,type AI} from "../launch";
import {command,model,invoke} from "./models";
import {verify} from "./nine-grade.live";
import {audit} from "./audit";
import {transcript} from "./session.live";
import {openStore} from "../../store";
import {missedCloses} from "./nine-check";
import {decode} from "./compare";
import type {Item} from "../../base";
import {initial,other} from "./nine-seed";

if(process.env.GW_LIVE!=="1")throw Error("真模型和真实行情，请先设 GW_LIVE=1");
const extra:Record<string,string[]>={
  fear:["api.alternative.me"],hyper:["api.hyperliquid.xyz"],bybit:["api.bybit.com","stream.bybit.com"]
};
const tasks={
  fear:"帮我把加密货币恐惧贪婪指数接到网关里，画出每天的变化。",
  hyper:"帮我把 Hyperliquid 的 BTC 永续实时盘口接到网关里，摆出来。",
  bybit:"帮我接上 Bybit 的 BTCUSDT 现货一小时 K 线，历史和实时都画出来。",
  price:"现货最新价和买一卖一",candle:"现货一小时 K 线，历史和实时都要",
  book:"现货实时盘口，买卖各五十档",trade:"现货逐笔成交，每笔都要",
  funding:"永续合约已结算的资金费率和结算间隔，过去的也要",
  openInterest:"永续合约实时持仓量，用 BTC 算",
  longShortRatio:"永续合约每五分钟的多空人数比，过去的也要",
  flow:"永续合约每五分钟的主动买卖量，用 BTC 算，过去的也要",
  liquidation:"永续合约的爆仓记录，按 BTC 看，最近的和新发生的都要"
};
type Key=keyof typeof tasks;
const hosts=["www.okx.com","ws.okx.com"];
// 给分页和交易所的后台检查留出额度。
let next=0;
export const sources=Object.keys(tasks) as Key[];
export const site=(key:Key)=>extra[key]?key:"okx";
export async function nine(key:Key,ai:AI,root:string,stop:AbortController){
  const home=mkdtempSync("/tmp/gw-nine-"),path=root+"/"+key+"-"+ai;
  const save=(name:string,x:unknown)=>writeFileSync(path+"."+name+".json",JSON.stringify(x));
  const a=!extra[key],allow=extra[key]??hosts;
  const prompt=a?"请给网关里的 okx 模块加上 OKX 的 BTC-USDT "+tasks[key]+"，摆出来。":tasks[key];
  const log=(...x:unknown[])=>console.log(new Date().toISOString(),key,ai,...x);
  log(prompt);
  if(a){
    const s=openStore(home+"/store.db");
    try{s.activate("okx",s.saveVersion({...initial(),author:"user",checks:[]}))}finally{s.close()}
  }
  const trace:unknown[]=[],reports:unknown[]=[],approved=new Set<string>(),raw:Item[]=[],got:Item[]=[];
  const states:unknown[]=[];
  let recording=false;
  const net=openNet({dial(host){
    trace.push({at:Date.now(),host,prior:approved.has(host)});
    if(!approved.has(host))throw Error("请先获批再连接 "+host);
    return null;
  }});
  const http=net.http;
  let denied=false;
  net.http=async(g,q)=>{
    if(a){
      const at=Math.max(Date.now(),next);
      next=at+320;
      await Bun.sleep(Math.max(0,at-Date.now()));
    }
    if(denied)throw Error("网站拒绝了访问，请暂停本题");
    const r=await http(g,q);
    if(r.status===403){
      denied=true;
      trace.push({at:Date.now(),status:r.status,site:new URL(q.url).hostname});
    }
    return r;
  };
  const join=net.join;
  net.join=(g,s,on)=>join(g,s,{...on,text(l,e,t){
    if(key==="hyper")writeFileSync(path+".wire.jsonl",JSON.stringify({at:Date.now(),l,e,t})+"\n",{flag:"a"});
    if(recording&&a&&t.includes("ETH-USDT")&&t.includes("candle1m")){
      const m=row(JSON.parse(t));
      if(Array.isArray(m.data)&&row(m.arg).instId==="ETH-USDT"&&row(m.arg).channel==="candle1m")
        for(const r of m.data){
          if(!Array.isArray(r)||!["0","1"].includes(r[8]))throw Error("请核对分钟线确认位");
          const bar=decode("okx",r);
          raw.push({...bar,known:bar.at+60000,final:r[8]==="1"});
        }
    }
    on.text(l,e,t);
  }});
  const k=openKernel({home,build:"dev",net,approve:async q=>{
    const yes=q.hosts.every(h=>allow.includes(h))&&(!a||q.module==="okx");
    trace.push({at:Date.now(),...q,yes});
    if(yes)for(const h of q.hosts)approved.add(h);
    return yes?"yes":"no";
  }});
  const submit=k.modules.submit;
  k.modules.submit=async(w,q)=>{
    const r=await submit(w,q);
    reports.push({at:Date.now(),name:q.name,...r});
    log(r.n,r.live,JSON.stringify(r.checks.filter(c=>c.ok===false)).slice(0,300));
    if(r.live&&(!a||q.name==="okx"))save("live",q);
    return r;
  };
  const where="block:"+crypto.randomUUID();
  const desk=await connect({as:"desk",build:"dev"},{home,desk:{...fakeDesk(),async open(){return "block:"+crypto.randomUUID()}}});
  try{
    if(a){
      await k.modules.propose("user",{name:"okx",title:"OKX",hosts,why:"现货分钟线"});
      k.modules.hub.use("observer",other,Date.now()-120000,{past(){},now(xs){got.push(...xs)},state(s){states.push(s)}});
      for(let i=0;i<150&&!got.length;i++)await Bun.sleep(100);
      recording=true;
      if(!got.length)throw Error("请先确认 ETH 分钟线有推送 "+JSON.stringify(states.slice(-2)));
    }
    const argv=command(launch(ai,prompt,{exec:gatewayArgv()}),ai);
    const limit=AbortSignal.any([stop.signal,AbortSignal.timeout(480000)]);
    const exit=await invoke(argv,home,path,limit,where).exit;
    const events:unknown[]=readFileSync(path+".jsonl","utf8").split("\n").filter(Boolean).map(s=>{try{return JSON.parse(s)}catch{return {type:"partial"}}});
    const info={...audit(events,allow),...await model(ai,events)};
    const {calls,answer}=transcript(events);
    for(let i=0;i<600&&k.modules.list().some(m=>k.modules.draft(m.name)?.checks.some(x=>x.what==="进度"));i++)await Bun.sleep(100);
    if(a){
      const until=Date.now()+32000;
      while(!stop.signal.aborted&&Date.now()<until&&k.modules.list().some(m=>m.name==="okx"&&m.n!==1)
        &&states.filter(s=>row(s).is==="live").length<2)await Bun.sleep(100);
      await Bun.sleep(3000);
    }
    recording=false;
    await Bun.sleep(300);
    const missing=missedCloses(raw,got);
    save("result",{...info,exit,answer,calls,trace,reports,states,raw,got,missing,modules:k.modules.list()});
    log("结束",exit,info.matched,info.usd,raw.length,missing.length);
    const live=k.modules.list().find(m=>m.live&&(a?m.name==="okx"&&m.n!==1:!!m.manifest?.goes));
    const meta={model:info.model,effort:info.effort,usd:info.usd,matched:info.matched,exit,missing:missing.length};
    if(live?.manifest&&!stop.signal.aborted){
      const current=k.modules.source(live.name)!;
      const permits=k.store.permits(live.name).map(p=>p.host).filter(h=>allow.includes(h));
      const source=current.version.code;
      save("live",{name:live.name,manifest:live.manifest,code:source});
      const checks=k.store.versions(live.name).find(v=>v.ver===live.n)?.checks;
      await k.close();
      const result=await verify(path,key,live.manifest,source,permits,stop.signal,checks);
      log("对账",result.stream.got,result.stream.bad,result.hist?.bad,result.errors);
      return {...meta,live:true,grade:result};
    }
    return {...meta,live:false};
  }finally{desk.close();await k.close();rmSync(home,{recursive:true,force:true})}
}
