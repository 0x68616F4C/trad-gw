import {closeSync,openSync,writeFileSync} from "node:fs";
import {positionEnv} from "../../desk";
import {createInterface} from "node:readline";
import {spawn} from "node:child_process";
import {row} from "../../door";
import type {AI} from "../launch";

const config={claude:"claude-opus-5-6",codex:"gpt-6.3-astra",effort:"medium",budget:"5"} as const;
export function command(argv:string[],ai:AI,calculate=false,web=false){
  const flags=ai==="claude"?["-p","--verbose","--output-format","stream-json","--max-budget-usd",config.budget,"--model",config.claude]:
    ["exec","--json","--skip-git-repo-check","-m",config.codex];
  const cmd=[argv[0]!,...flags,"--effort",config.effort,...argv.slice(1)];
  if(ai==="claude"&&calculate){
    const i=cmd.indexOf("--allowedTools");
    if(i<0||cmd[i+1]!=="mcp__gateway")throw Error("请检查 launch 的工具授权参数");
    cmd.splice(i+2,0,"Bash(python3:*)","Bash(bun:*)","Bash(node:*)","Write");
  }
  // 平时由用户点同意，非交互的考试先放行上网查。
  if(ai==="claude"&&web)cmd.splice(cmd.indexOf("--allowedTools")+2,0,"WebSearch","WebFetch");
  return cmd;
}

// exec 的 JSONL 没有模型，只问本场线程的元数据，不取对话。
async function metadata(threadId:string){
  const p=spawn("codex",["app-server"],{stdio:["pipe","pipe","ignore"],timeout:8000});
  const done=new Promise<void>(resolve=>{p.once("close",()=>resolve());p.once("error",()=>resolve())});
  const lines=createInterface({input:p.stdout});
  const send=(id:number,method:string,params:object)=>p.stdin.write(JSON.stringify({id,method,params})+"\n");
  p.stdin.on("error",()=>{});
  try{
    send(1,"initialize",{clientInfo:{name:"exam",version:"1"}});
    for await(const line of lines){
      const x=row(JSON.parse(line));
      if(x.error)break;
      if(x.id===1)send(2,"thread/read",{threadId,includeTurns:false});
      if(x.id===2)return row(row(x.result).thread);
    }
  }finally{p.stdin.end();await done}
}

export async function model(ai:AI,events:unknown[]){
  let actual:string|null=null,effort:string|null=null;
  for(const e of events){
    try{
      const x=row(e);
      if(ai==="claude"&&x.type==="assistant"){
        const m=row(x.message).model;
        if(typeof m==="string")actual=m;
      }
      if(ai==="codex"&&x.type==="thread.started"&&typeof x.thread_id==="string"){
        const t=await metadata(x.thread_id);
        if(typeof t?.model==="string")actual=t.model;
        if(typeof t?.reasoningEffort==="string")effort=t.reasoningEffort;
      }
    }catch{/* 没拿到回报时保留空值，不能用命令冒充。 */}
  }
  return {model:actual,effort,requested:config[ai],requestedEffort:config.effort,
    matched:actual?.split("/").at(-1)===config[ai]&&(effort===config.effort||ai==="claude"&&!effort)};
}

// 非交互客户端也遵守工作区的窗口约束，不改用户配置和工具列表。
function workspace(home:string){
  const rule="不要用界面控制、浏览器插件或 AppleScript 操作用户的任何窗口，不切换会话，不弹窗。只读公开资料，不登录、不付费、不下单。";
  for(const file of ["AGENTS.md","CLAUDE.md"])writeFileSync(home+"/"+file,rule);
}

// MCP 子进程跟客户端一起退，避免遗留的请求在临时内核关闭后重启它。
export function invoke(cmd:string[],home:string,path:string,limit:AbortSignal,where?:string){
  workspace(home);
  writeFileSync(path+".argv.json",JSON.stringify(cmd));
  const out=openSync(path+".jsonl","w"),err=openSync(path+".stderr","w");
  const child=spawn(cmd[0]!,cmd.slice(1),{cwd:home,detached:true,stdio:["ignore",out,err],
    env:{...process.env,GW_HOME:home,GW_BUILD:"dev",...(where?{[positionEnv[0]!]:where}:{})}});
  closeSync(out);closeSync(err);
  function kill(){if(child.pid)try{process.kill(-child.pid,"SIGKILL")}catch{/* 已退出 */}}
  limit.addEventListener("abort",kill);
  if(limit.aborted)kill();
  const exit=new Promise<number|null>(resolve=>{
    child.once("exit",resolve);child.once("error",()=>resolve(-1));
  }).finally(()=>{limit.removeEventListener("abort",kill);kill()});
  return {exit,kill};
}
