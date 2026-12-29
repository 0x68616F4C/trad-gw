import {expect,test} from "bun:test";
import type {Client} from "../door";
import {add,choices} from "./add";

test("AI 第一版没过不算完，等它改好摆图；会话退出才报错",async()=>{
  const market=choices[0]!,steps:string[]=[];
  let asked=0,alive=true;
  const version=(n:number,ok:boolean)=>({n,live:ok,errors:[],checks:[{what:"读法",ok,say:ok?"":"缺少字段 c"},{what:"进度",ok:true,say:""}]});
  const chart={block:"3",version:1,where:"会话",owner:"会话",menu:{block:"chart",panes:[{layers:[{as:"candles",feed:{module:market.name}}]}]}};
  const c={connected:true,async call(x:{do:string}){
    if(x.do==="draft"){asked++;return asked===1?null:!alive||asked<4?version(1,false):version(2,true)}
    if(x.do==="find")return alive&&asked>=4?{blocks:[chart],modules:[{name:market.name,live:true}]}:{blocks:[],modules:[]};
    if(x.do==="propose")return {ok:true};
    return x.do==="open"?"会话":true;
  }} as unknown as Client;
  const run=()=>add(c,{market,coin:"BTC",period:"1h",agent:"codex",prompt:"画图",env:[],path:"/tmp/gw-none:"+import.meta.dir,
    signal:new AbortController().signal,step:(_,say)=>steps.push(say),running:async()=>alive});
  const which=Bun.which;
  Bun.which=()=>"/usr/bin/true";
  try{
    expect((await run()).block).toBe("3");
    expect(steps).toContain("第 1 版 · 1 项通过 · 行情字段不对，等 AI 改");
    asked=0;alive=false;
    await expect(run()).rejects.toThrow("AI 会话已退出");
  }finally{Bun.which=which}
});
