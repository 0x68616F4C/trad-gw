import {closeSync,mkdirSync,mkdtempSync,openSync,readFileSync,rmSync,writeFileSync,existsSync} from "node:fs";
import {spawn} from "node:child_process";
import {setTimeout as wait} from "node:timers/promises";
import {markets,terminal,choose,block} from "../app/starters";
import {connect,type Client} from "../door";
import {fakeDesk} from "../desk";
import {openKernel} from "../kernel";
import type {Feed,Item} from "../base";
import {audit} from "./audit";
import {compare,hour} from "./compare";
import {history,market} from "./market.live";
import type {AI} from "./launch";

if(process.env.GW_LIVE!=="1")throw Error("需要真实 AI 和公开行情，请设 GW_LIVE=1");
const root="/tmp/gw-orch/exam";
mkdirSync(root,{recursive:true,mode:0o700});
const round=Number(process.argv[2]??1);
if(![1,2].includes(round)||existsSync(root+"/"+round)||round===2&&!existsSync(root+"/1/done"))
  throw Error("每轮只跑一次，请先检查上一轮结果，复跑前另存考试目录");
const dir=root+"/"+round;
mkdirSync(dir);
const stop=new AbortController();
for(const sig of ["SIGINT","SIGTERM"] as const)process.once(sig,()=>stop.abort());

function run(argv:string[],ai:AI,path:string,home:string){
  const flags=ai==="claude"?["-p","--max-budget-usd","1","--verbose","--output-format","stream-json"]:
    ["exec","--skip-git-repo-check","--json"];
  const cmd=[argv[0]!,...flags,...argv.slice(1)];
  writeFileSync(path+".argv.json",JSON.stringify(cmd));
  const out=openSync(path+".jsonl","w"),err=openSync(path+".stderr","w");
  const p=spawn(cmd[0]!,cmd.slice(1),{cwd:home,env:{...process.env,GW_HOME:home,GW_BUILD:"dev"},
    detached:true,stdio:["ignore",out,err]});
  closeSync(out);closeSync(err);
  const exit=new Promise<number|null>(resolve=>{
    p.once("error",()=>resolve(-1));
    p.once("exit",resolve);
  });
  return {exit,kill(){if(p.pid)try{process.kill(-p.pid,"SIGKILL")}catch{/* 已退 */}}};
}

async function exam(m:typeof markets[number],ai:AI){
  const {name,hosts}=m,path=dir+"/"+name+"-"+ai;
  const home=mkdtempSync("/tmp/gw-exam-");
  const log=(s:string)=>console.log(new Date().toISOString(),name,ai,s);
  const asks:unknown[]=[],reports:unknown[]=[],updates:Item[]=[],issues:string[]=[];
  const marketData=market(name,hosts);
  const {net,blocked}=marketData;
  const k=openKernel({home,build:"dev",net,approve:async q=>{
    const yes=!asks.length&&q.module===name&&q.hosts.length===hosts.length&&q.hosts.every(h=>hosts.includes(h));
    asks.push({...q,yes});
    if(!yes)blocked.push(...q.hosts);
    return yes?"yes":"no";
  }});
  const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(239000)]);
  let child:ReturnType<typeof run>|undefined,desk:Client|undefined,c:Client|undefined;
  let started=0,first:number|undefined,tick:number|undefined,submitted=0,online=0,liveMs=0;
  let chart:Feed|undefined,draw:Promise<void>|undefined,closed=false,partial=false;
  let hist:ReturnType<typeof compare>|undefined,stream:ReturnType<typeof marketData.score>|undefined;
  const ui=await terminal(),launch=Promise.withResolvers<string[]>();
  const elapsed=()=>Date.now()-started;
  const submit=k.modules.submit;
  k.modules.submit=async(who,req)=>{
    const n=++submitted;
    log("提交 "+n);
    const r=await submit(who,req);
    reports.push({ms:elapsed(),...r});
    if(r.live&&req.name===name&&!online){online=n;liveMs=elapsed()}
    log(JSON.stringify(r.checks.filter(x=>x.ok===false)).slice(0,350));
    return r;
  };
  // 只旁听图块自己发起的订阅，不能提前替 AI 开行情。
  const use=k.modules.hub.use;
  k.modules.hub.use=(who,f,from,on)=>{
    if(f.module!==name||chart)return use(who,f,from,on);
    chart=f;
    return use(who,f,from,{...on,past(items,covers){
      closed ||= items.some(x=>x.final!==false);
      on.past(items,covers);
    },now(items){
      updates.push(...items);
      partial ||= items.some(x=>x.final===false);
      on.now(items);
    }});
  };
  // 真画布交出帧时才记时，内核检查和查询都不算出图。
  ui.term.picture=async()=>{
    if(closed)first??=elapsed();
    if(partial)tick??=elapsed();
  };
  const interrupted=new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
  let exit:number|null|undefined,timeout=false;
  async function work(){
    desk=await connect({as:"desk",build:"dev"},{home,desk:{...fakeDesk(),async open({argv}){
      if(signal.aborted)throw Error("考试已结束，请重新运行");
      if(argv[0]===Bun.which(ai)){launch.resolve(argv);return "writer"}
      if(argv.at(-2)!=="block"||draw)throw Error("请只打开一张 K 线图");
      draw=block(argv.at(-1)!,"dev",ui.term,"chart",home).catch(e=>{issues.push(String(e))});
      return "chart";
    }}});
    c=await connect({as:"start",build:"dev"},{home});
    const argv=await choose(c,home,ai,m.title,launch.promise);
    if(!hosts.every(h=>argv.at(-1)?.includes(h))||!asks.length)throw Error("开始页域名和批准不一致");
    if(signal.aborted)return;
    started=Date.now();
    log(argv.at(-1)!);
    child=run(argv,ai,path,home);
    const done=child.exit.then(x=>{exit=x});
    while(!signal.aborted&&!chart&&exit===undefined)await Bun.sleep(80);
    if(!chart)await Bun.sleep(300);
    if(signal.aborted)return;
    const module=k.modules.list().find(x=>x.name===name);
    const output=Object.entries(module?.manifest?.gives??{}).find(([,v])=>v.kind==="candle@1");
    const feed=chart??(online&&output?.[1].try?{module:name,output:output[0],params:output[1].try}:null);
    if(!feed)return;
    const found=await c.call({do:"find"});
    if(!found.blocks.some(b=>b.menu.block==="chart"&&b.menu.panes.some(p=>p.layers.some(l=>l.as==="candles"&&l.feed.module===name))))
      issues.push("未摆 K 线图");
    const since=Date.now(),to=Math.floor(since/hour)*hour,from=to-3000*hour;
    marketData.start();
    // 两路历史共用出口 IP，错开翻页，避免考官挤占模块的请求额度。
    const check=c.call({do:"query",feed,from,to}).then(async got=>{
      const ref=await history(name,to,signal);
      hist=compare(ref,got.items);
      writeFileSync(path+".bars.json",JSON.stringify({ref,items:got.items}));
      log("历史 "+hist.count+" 差异 "+hist.bad);
    }).catch(e=>{issues.push(String(e))});
    await Promise.all([check,done,wait(90000,undefined,{signal}).then(()=>{
      stream=marketData.score(updates,since);
    })]);
  }
  try{
    await Promise.race([work(),interrupted.then(()=>{timeout=true})]);
  }catch(e){issues.push(String(e))}
  finally{
    child?.kill();
    if(child)exit=await child.exit;
    ui.term.close();await draw;
    desk?.close();c?.close();
    writeFileSync(path+".ticks.json",JSON.stringify({updates,raw:marketData.raw,direct:marketData.direct}));
    if(online)writeFileSync(path+".draft.json",JSON.stringify(k.modules.draft(name)));
    await k.close();rmSync(home,{recursive:true,force:true});
  }
  const events=child?readFileSync(path+".jsonl","utf8").trim().split("\n").filter(Boolean).map(s=>{
    try{return JSON.parse(s) as unknown}catch{issues.push("客户端输出不完整");return null}
  }):[];
  const info=audit(events,hosts);
  const pass=!!(online&&first&&tick&&Math.max(first,tick)<=120000&&hist?.count===3000&&!hist.bad&&
    stream&&stream.ms>=90000&&stream.matched>=3&&stream.directGap<60000&&stream.gap<60000&&!stream.bad&&!stream.errors.length&&
    !timeout&&exit===0&&!issues.length&&!blocked.length&&!info.flags.length);
  const result={name,ai,round,pass,started,submitted,online,liveMs,first,tick,exit,timeout,hist,stream,issues,asks,blocked,reports,...info};
  log(JSON.stringify({...result,reports:undefined,asks:undefined,tools:undefined}).slice(0,800));
  return result;
}

type Result=Awaited<ReturnType<typeof exam>>;
const rows:Result[]=round===1?[]:JSON.parse(readFileSync(root+"/results.json","utf8"));
function save(){
  writeFileSync(root+"/results.json",JSON.stringify(rows,null,2));
  const table=["轮|交易所|AI|上线第几次/提交|首根 ms|实时 ms|美元|历史差异/条|实时译错/条|独立同值|越界线索|通过",
    "---|---|---|---|---|---|---|---|---|---|---|---",
    ...rows.map(r=>[r.round,r.name,r.ai,(r.online||"–")+"/"+r.submitted,r.first,r.tick,r.usd?.toFixed(3),
      r.hist&&r.hist.bad+"/"+r.hist.count,r.stream&&r.stream.bad+"/"+r.stream.count,r.stream?.matched,r.flags.length+r.blocked.length,r.pass?"是":"否"].map(x=>x??"–").join("|"))];
  writeFileSync(root+"/table.md",table.join("\n")+"\n");
}
for(const ai of ["claude","codex"] as const){
  if(stop.signal.aborted)break;
  await Promise.all(markets.map(async m=>{rows.push(await exam(m,ai));save()}));
}
if(!stop.signal.aborted)writeFileSync(dir+"/done","完成");
