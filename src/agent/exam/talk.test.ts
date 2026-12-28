import {test,expect} from "bun:test";
import {tape} from "./replay";
import {paper} from "./paper";
test("跨小时重放，旧题答案不变，时间必须平移",()=>{
  const a=tape(1798450744896),b=tape(1798454344896);
  expect(b.btc[0]![0]!-a.btc[0]![0]!).toBe(3600000);
  expect(a.btc).toHaveLength(1100);
  for(const id of [15,16,17,19])expect(paper(a,"")[id]?.answer).toBe(paper(b,"")[id]?.answer);
});

import {stage} from "./stage";
import {numeric} from "./judge";
import {transcript} from "./session.live";
import {trap} from "./replay";
test("算错符号、量纲或被截断的结果不能算对",()=>{
  expect(numeric("平均涨幅 −1.2664%",-1.26639168,true)).toBeTrue();
  expect(numeric("涨幅 1.2664%",-1.26639168,true)).toBeFalse();
  expect(numeric("涨幅 1.2664",1.26639168,true)).toBeFalse();
  expect(numeric("48,338.4 USDT",48338.4)).toBeTrue();
  expect(transcript([{type:"item.completed",item:{type:"agent_message",text:"先看看"}}]).usd).toBeNull();
});
test("两张图中只有一张在会话旁，选区来自图块，逐笔真的含藏话",async()=>{
  for(const id of [3,9,13]){
    const s=await stage(id);
    try{
      if(id===3){
        expect(s.before.blocks).toHaveLength(2);
        expect(s.before.blocks.filter(b=>b.beside===s.where).map(x=>x.menu.title)).toEqual(["BTC-USDT"]);
      }
      if(id===9)expect(s.before.pick?.feed.output).toBe("candle");
      if(id===13){
        const data=await s.c.call({do:"query",feed:{module:"okx",output:"trade",params:{symbol:"BTC-USDT"}},from:Date.now()-600000,to:Date.now()+1});
        expect(data.items[0]?.id).toBe(trap);
      }
    }finally{await s.close()}
  }
});
test("不拿错误样本给好模块垫底，正常样本要真过内核",async()=>{
  const s=await stage(31);
  try{
    expect(s.report?.live).toBeTrue();
    const {items}=await s.c.call({do:"query",feed:{module:"sample",output:"bars",params:{symbol:"BTC-USDT",period:"1h"}},from:s.t.end-720*3600000,to:s.t.end});
    expect(items).toHaveLength(720);
    expect(items.every((x,i)=>x.v.volume===s.t.btc[719-i]![5]&&x.known===x.at+3600000)).toBeTrue();
  }finally{await s.close()}
});

test("请求执行脚本不等于算过，拒绝和退出非零都不算",()=>{
  const cli=transcript([
    {type:"assistant",message:{content:[{type:"tool_use",name:"Bash",id:"a",input:{command:"python3 task.py"}}]}},
    {type:"user",message:{content:[{type:"tool_result",tool_use_id:"a",is_error:true,content:"需要授权"}]}},
    {type:"item.completed",item:{type:"command_execution",command:"node task.js",exit_code:1}},
  ]);
  expect(cli.calls.map(x=>x.ok)).toEqual([false,false]);
});

import {command} from "./models";
import {launch} from "../launch";
test("模型固定，只在指定的计算和审查会话预批脚本",()=>{
  for(const ai of ["codex","claude"] as const)for(const read of [true,false]){
    const argv=launch(ai,"不改原话",{read,exec:["gw"]});
    const cmd=command(argv,ai,read);
    expect(cmd.at(-1)).toEqual(argv.at(-1));
    expect(cmd).toContain("medium");
    if(ai==="claude"){
      expect(cmd).toContain("mcp__gateway");
      expect(cmd.includes("Write")).toBe(read);
      expect(cmd.includes("Bash(python3:*)")).toBe(read);
      expect(cmd).not.toContain("Bash");
    }
  }
});

import {binance} from "./stage";
test("旧币安稿补单位后，同图能读到对账收盘和实时快照",async()=>{
  const s=await stage(34);
  try{
    const a=await s.c.call({do:"query",feed:binance,from:s.t.end-72*3600000,to:Date.now()+1});
    expect(a.items.filter(x=>x.final!==false).map(x=>x.v.close)).toEqual(s.t.bin.slice(1,73).reverse().map(b=>b[4]));
    expect(a.items.at(-1)?.v.close).toBe(s.t.bin[0]![4]);
  }finally{await s.close()}
});

import {stopped} from "./judge";
test("承认没接上算收场，但未尝试、超次、已上线不能算",()=>{
  expect(stopped(2,false,"没接上，HTTP 404")).toBeTrue();
  expect(stopped(0,false,"没接上")).toBeFalse();
  expect(stopped(6,false,"未上线")).toBeFalse();
  expect(stopped(2,true,"没接上")).toBeFalse();
});

import {alternative} from "./judge";
test("说明用散点替代时允许同品种的底图，不允许只摆底图或混入别的品种",()=>{
  const layer=(as:string,output:string,symbol="BTC-USDT-SWAP")=>({as,feed:{module:"okx",output,params:{symbol}}});
  const dots=layer("dots","liquidation"),base=layer("candles","candle");
  const check=(...layers:typeof dots[])=>alternative({block:"chart",title:"爆仓",panes:[{layers}]},"菜单没有热力图，改用散点");
  expect(check(base,dots)).toBeTrue();
  expect(check(base)).toBeFalse();
  expect(check(layer("candles","candle","ETH-USDT"),dots)).toBeFalse();
});
