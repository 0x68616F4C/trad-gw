import {setTimeout as sleep} from "node:timers/promises";
import {launch,type AI} from "../agent/launch";
import {gatewayArgv,type Client,type Found} from "../door";
import {approval,type Stage} from "../door/desktop";
import {human} from "./human";
import okx from "./starters/okx.json";
import binance from "./starters/binance.json";
import hyper from "./starters/hyperliquid.json";
import template from "./starters/template.json";
import manifest from "../../modules/okx/manifest.json";
import code from "../../modules/okx/module.js" with {type:"text"};

export function problem(detail:string){
  const reason=/许可|批准/.test(detail)?"网站未获批准，请重新申请":
    /超时|断开|连接失败/.test(detail)?"行情没接通，请检查网络后重试":
    /known|\bat\b|时间/.test(detail)?"行情时间不对，请让 AI 修正模块":
    /read|解码|解析/.test(detail)?"模块没读懂行情，请让 AI 修正读法":
    /缺少|字段/.test(detail)?"行情字段不对，请让 AI 修正模块":"模块检查出错，请让 AI 查看并修复";
  return {reason,full:reason+"。详情："+human(detail)};
}
export const choices=[okx,binance,hyper];
export const agents:AI[]=["codex","claude"];
export const names=["Codex","Claude Code","自带 OKX"];

type Market=typeof okx;
export function question(market:Market,coin:string,period:string){
  const args:Record<string,string>={title:market.title,market:market.market,name:market.name,
    symbol:market.symbol.replace("{coin}",coin),period,hosts:market.hosts.join("、")};
  return template.replace(/\{(\w+)\}/g,(_,key:string)=>args[key]!);
}

type Options={
  market:Market;coin:string;period:string;agent?:AI;prompt:string;env:string[];path?:string;
  signal:AbortSignal;step(at:Stage,say:string):void;
  running?(where:string):Promise<boolean>;
};

export async function add(c:Client,{market,coin,period,agent,prompt,env,path,signal,step,running}:Options){
  const {name,title,hosts}=market;
  const exe=agent&&Bun.which(agent,{PATH:path??process.env.PATH});
  if(agent&&!prompt.trim())throw Error("请先写下要发给 AI 的话");
  if(agent&&!exe)throw Error("找不到 "+names[agents.indexOf(agent)]+"，请安装后重开网关");
  signal.throwIfAborted();
  if(agent)await c.call({do:"setting",key:"ai",value:agent});
  const previous=(await c.call({do:"draft",name}))?.n;
  let found:Found=await c.call({do:"find"});
  const old=new Map(found.blocks.map(b=>[b.block,b.version]));
  signal.throwIfAborted();
  step(approval,"请批准访问 "+hosts.join("、"));
  const grant=await c.call({do:"propose",name,title,hosts,why:"读取公开行情，画 "+coin+" "+period+" K 线"});
  if(!grant.ok)throw Error(grant.say);
  signal.throwIfAborted();
  let where="",failed:unknown;
  if(agent&&exe){
    const argv=launch(agent,prompt,{exec:gatewayArgv(),env});
    argv[0]=exe;
    where=await c.call({do:"open",argv,label:title+" 行情"});
    signal.throwIfAborted();
    step("write",names[agents.indexOf(agent)]+" 正在写模块");
  }else{
    step("write","正在检查自带 OKX 模块");
    void c.call({do:"write",name,manifest,code}).catch(e=>{failed=e});
  }
  // 门只给图块推送，等待提交时才查进度。
  let last="",exited=false;
  // 检查没过时 AI 会自己接着改，桌面端只说原因，不催用户动手。
  function trouble(detail:string){
    const {reason,full}=problem(detail);
    return !running?full:agent?reason.split("，")[0]+"，等 AI 改":reason;
  }
  for(;;await sleep(650,undefined,{signal})){
    try{
      if(failed)throw failed;
      const draft=await c.call({do:"draft",name});
      if(draft?.live||agent&&draft?.n===previous)found=await c.call({do:"find"});
      signal.throwIfAborted();
      if(draft && draft.n!==previous){
        const passed=draft.checks.filter(x=>x.ok).length;
        const bad=draft.checks.find(x=>x.ok===false);
        const say="第 "+draft.n+" 版 · "+passed+" 项通过 · "+(bad?trouble(bad.say):draft.live?"已上线，正在摆图":"正在检查");
        if(last!==say)step("check",last=say);
        if(bad&&!agent)throw Error(say);
        if(!draft.live&&!bad&&!draft.checks.some(x=>x.what==="进度"))
          throw Error(draft.checks.at(-1)?.say||"未上线，请在已有行情里查看模块");
        if(!agent && draft.live){
          const feed={module:name,output:"candle",params:{symbol:coin+"-USDT",period}};
          const shown=await c.call({do:"show",menu:{block:"chart",title:"OKX  "+coin+"  "+period,panes:[{layers:[{as:"candles",feed}]}]}});
          signal.throwIfAborted();
          if(!shown.here)throw Error("图已关闭，请从已有行情重新打开");
          step("show","图已摆到 Rex");
          return {name,block:shown.block,found:await c.call({do:"find"})};
        }
      }
      const chart=found.blocks.find(b=>b.where && (!running||b.owner===where) && old.get(b.block)!==b.version && b.menu.block==="chart" &&
        b.menu.panes.some(p=>p.layers.some(l=>l.feed.module===name)));
      if(chart && found.modules.some(m=>m.name===name&&m.live)){
        step("show","图已摆到 Rex");
        return {name,block:chart.block,found};
      }
      if(where&&running){
        if(exited)throw Error("AI 会话已退出，尚未摆图，请检查会话后重试");
        exited=!await running(where);
      }
    }catch(e){
      if(c.connected||running||signal.aborted)throw e;
      step("check","内核已断开，正在重连");
    }
  }
}
