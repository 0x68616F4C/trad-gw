import {mkdirSync,mkdtempSync,writeFileSync} from "node:fs";
import {exam,save} from "./exam.live";
import {markets} from "./start.live";
import {nine,sources,site} from "./nine.live";
import {stage} from "./stage";
import {session} from "./session.live";
import {judge} from "./judge";
import type {AI} from "../launch";
if(process.env.GW_LIVE!=="1")throw Error("要调用真实 AI，请设置 GW_LIVE=1");
const args=process.argv.slice(2);
const last=args.at(-1);
const ais:AI[]=last==="claude"||last==="codex"?[last]:["claude","codex"];
if(ais.length===1)args.pop();
const ids=args.length?[...new Set(args.map(Number))]:Array.from({length:35},(_,i)=>i+1);
if(ids.some(n=>!Number.isInteger(n)||n<1||n>35))throw Error("请用 1 到 35 的题号，最后可填 claude 或 codex");
const stop=new AbortController();
for(const sig of ["SIGINT","SIGTERM"] as const)process.on(sig,()=>stop.abort());
async function run(id:number,ai:AI,dir:string){
  const path=dir+"/"+id+"-"+ai;
  const s=await stage(id);
  try{
    const {task,before,report}=s;
    const meta={id,ai,task,before,report,now:s.t.now,where:s.where};
    writeFileSync(path+".json",JSON.stringify(meta));
    if(report&&!report.live)return {id,ai,status:"内核拦截",why:report.checks.find(c=>c.ok===false)?.say};
    if(stop.signal.aborted)return {id,ai,status:"停止"};
    const reply=await session(s,ai,path,stop.signal);
    const result=await judge(s,reply);
    const evidence={...meta,...reply,...result,asks:s.asks,errors:s.errors,requests:s.mock.requests,dials:s.dials};
    writeFileSync(path+".json",JSON.stringify(evidence,null,2));
    return {id,ai,model:reply.model,effort:reply.effort,requestedEffort:reply.requestedEffort,status:result.status,why:result.why,steps:reply.calls.length,seconds:reply.ms/1000,usd:reply.usd,excerpt:reply.answer.slice(0,130)};
  }finally{await s.close()}
}
// 不指定题号就连开始页、九种行情和新增来源一起跑。真交易所同站串行。
const root="/tmp/gw-orch/talk";
mkdirSync(root,{recursive:true,mode:0o700});
const dir=mkdtempSync(root+"/medium-");
console.log(dir);
const jobs:{name:string;host:string;ai:AI;start:()=>Promise<object>}[]=[];
const bars:Awaited<ReturnType<typeof exam>>[]=[];
for(const id of ids)for(const ai of ais)
  jobs.push({name:String(id),host:"",ai,start:()=>run(id,ai,dir)});
if(!args.length){
  for(const name of ["bars","nine"])mkdirSync(dir+"/"+name);
  for(const m of markets)for(const ai of ais)jobs.push({name:"bars/"+m.name,host:m.name,ai,async start(){
    const r=await exam(m,ai,dir+"/bars",1,stop);
    bars.push(r);save(dir+"/bars",bars);
    return {status:r.pass?"通过":"未过",model:r.model,usd:r.usd,why:r.issues.join("、")};
  }});
  for(const key of sources)for(const ai of ais)
    jobs.push({name:"nine/"+key,host:site(key),ai,start:()=>nine(key,ai,dir+"/nine",stop)});
}
const busy=new Set<string>(),rows:Record<string,unknown>[]=[];
const columns=["name","ai","model","status","steps","seconds","usd","why"];
async function worker(){
  while(jobs.length&&!stop.signal.aborted){
    const i=jobs.findIndex(j=>!busy.has(j.host));
    if(i<0)return;
    const {name,ai,host,start}=jobs.splice(i,1)[0]!;
    if(host)busy.add(host);
    try{
      const result=await start();
      rows.push({name,ai,status:"见对账记录",...result});
      console.log(name,ai,"status" in result?result.status:"见对账记录","why" in result?result.why:"");
    }catch(e){
      rows.push({name,ai,status:"考场错误",why:String(e)});
      console.error(name,ai,e);process.exitCode=1;
    }finally{busy.delete(host)}
    writeFileSync(dir+"/results.json",JSON.stringify(rows,null,2));
    const lines=rows.map(r=>columns.map(k=>String(r[k]??"–").replace(/[|\n]/g," ").slice(0,120)).join("|"));
    writeFileSync(dir+"/table.md",["题目|AI|模型|结果|工具次数|秒|美元|原因",columns.map(()=>"---").join("|"),...lines].join("\n")+"\n");
  }
}
await Promise.all(Array.from({length:4},worker));
