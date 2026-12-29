import {resolve} from "node:path";
import {status} from "../agent/launch";
import {online,rexDesk,running,positionEnv} from "../desk/rex";
import {bool,connect,gatewayArgv,gatewayHome,id,lines,word,type Id,type Row} from "../door";
import {forward} from "../door/desktop";
import {add,agents,choices,names,question} from "./add";
import {login} from "./login";
import {human} from "./human";
import {fallback,loginPath} from "./path";
import {usage} from "./settings";

const markets=choices.map(({name,title,hosts,coins,periods},i)=>({name,title,hosts,coins,periods,builtin:i===0}));
const send=(data:object)=>process.stdout.write(JSON.stringify(data)+"\n");

async function aiInfo(id:typeof agents[number]){
  const command=gatewayArgv().map(s=>"'"+s.replaceAll("'","'\\''")+"'").join(" ")+" mcp";
  const i=agents.indexOf(id);
  const state=await status(id);
  const help={ready:"",missing:i?"curl -fsSL https://claude.ai/install.sh | bash":"npm install -g @openai/codex",login:i?"claude auth login":"codex login",
    unknown:i?"claude auth status":"codex login status"}[state];
  return {id,title:names[i],state,path:Bun.which(id,{PATH:process.env.PATH}),help,
    connect:id+" mcp add "+(i?"--scope user ":"")+"gateway -- "+command};
}

export async function link(build:string){
  const home=gatewayHome(),life=new AbortController();
  const path=loginPath(life.signal).then(value=>process.env.PATH=value);
  process.env.PATH=fallback();
  let task:AbortController|undefined;
  function change(on:boolean){
    if(!on)task?.abort(Error("内核已断开，请重连后检查行情"));
    send({do:"link",on});
  }
  const where=rexDesk("").here(process.env)??"start:link:"+crypto.randomUUID();
  const dial=()=>connect({as:"start",build,where},{path,link:change});
  let client=dial();
  void client.catch(async()=>{
    change(false);
    while(!life.signal.aborted){
      await Bun.sleep(1000);
      if(life.signal.aborted)return;
      client=dial();
      try{await client;change(true);return}catch{}
    }
  });
  async function host(x:Row){
    await path;
    const job=login(home),r=rexDesk("").recovery;
    if(x.do==="login")job.set(bool(x.on,"on"));
    if(x.do==="recovery"){
      if(!r)throw Error("请先安装 Rex 再设置恢复");
      r.set(bool(x.on,"on"));
    }
    return {build,home,disk:usage(home),login:job.state(),markets,rex:await online(),
      recovery:r?{title:r.title,details:r.details,on:r.state()}:null};
  }
  async function request(x:Row){
    switch(x.do){
      case "host":case "login":case "recovery":return host(x);
      case "ais":await path;return Promise.all(agents.map(aiInfo));
      case "backup":{
        const file=resolve(word(x.file,"备份文件",4096));
        await client;
        const {copyStore,CopyError}=await import("../store/copy");
        try{return copyStore(home,file,false)}catch(e){
          if(e instanceof CopyError)throw e;
          throw Error("备份失败，请检查数据目录和目标写权限");
        }
      }
      case "cancel":task?.abort(Error("已停止等待，会话和检查仍可继续"));return true;
      case "prompt":case "add":{
        const market=choices.find(m=>m.name===x.market);
        const coin=word(x.coin,"币种"),period=word(x.period,"周期");
        if(!market||!market.coins.includes(coin)||!market.periods.includes(period))
          throw Error("请从行情列表选择交易所、币种和周期");
        const text=question(market,coin,period);
        if(x.do==="prompt")return text;
        const ai=x.ai;
        if(ai!=="codex"&&ai!=="claude"&&!(ai===null&&market===choices[0]))
          throw Error("请选择 Codex 或 Claude Code，只有 OKX 可用自带模块");
        const prompt=x.prompt===undefined?text:word(x.prompt,"发给 AI 的话",16000);
        if(task)throw Error("正在添加行情，请先停止等待");
        const current=task=new AbortController(),signal=current.signal;
        const timer=setTimeout(()=>current.abort(Error("等待超过十分钟，请检查会话和行情后重试")),600000);
        const begin=async()=>{
          await path;
          signal.throwIfAborted();
          if(!await online())throw Error("请先打开 Rex，行情图会显示在那里");
          if(ai){
            const info=await aiInfo(ai);
            if(info.state!=="ready")throw Error("请先确认 AI 已登录："+info.help);
          }
          const {name,block}=await add(await client,{market,coin,period,agent:ai??undefined,prompt,
            env:positionEnv,signal,running,step:(at,say)=>send({do:"step",at,say})});
          return {name,block};
        }
        try{return await Promise.race([begin(),new Promise<never>((_,reject)=>
          signal.addEventListener("abort",()=>reject(signal.reason)))])}
        finally{clearTimeout(timer);task=undefined}
      }
      default:{
        const ask=forward(x);
        return (await client).call(ask);
      }
    }
  }
  async function answer(x:Row){
    let key:Id|null=null;
    try{key=id(x.id);send({id:key,ok:await request(x)})}
    catch(e){send({id:key,err:human(e)})}
  }
  // 出错后丢到这一行结束，下一行仍从完整的 UTF-8 字符开始。
  const parser=()=>lines(1024**2,x=>void answer(x));
  let parse=parser(),skip=false;
  for await(const bytes of Bun.stdin.stream()){
    const chunk=Buffer.from(bytes);
    for(let pos=0;pos<chunk.length;){
      const end=chunk.indexOf(10,pos);
      const next=end<0?chunk.length:end+1;
      if(!skip)try{parse(chunk.subarray(pos,next))}catch{
        send({id:null,err:"请每行发送一个不超过 1 MB 的 JSON 对象"});
        parse=parser();skip=true;
      }
      if(end>=0)skip=false;
      pos=next;
    }
  }
  life.abort();task?.abort();
  void client.then(c=>c.close(),()=>{});
}
