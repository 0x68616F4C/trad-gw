import { mkdtempSync, rmSync } from "node:fs";
import { fakeDesk } from "../desk";
import { connect, type Client } from "../door";
import { openKernel } from "../kernel";
import { openTerm } from "../term";
import { block } from "./block";

const params={symbol:"BTC-USDT",period:"1h"};
const hosts=["www.okx.com","ws.okx.com"];
const manifest={
  name:"okx",title:"OKX",about:"公开现货小时线",
  goes:{http:["www.okx.com/api/v5/market/history-candles"],socket:["ws.okx.com"]},
  symbols:{"*-USDT":"USDT"},
  gives:{candles:{kind:"candle@1",live:"socket",params:{symbol:["BTC-USDT"],period:["1h"]},try:params}}
};
const code=`
const params={symbol:"BTC-USDT",period:"1h"};
function bar(r){
  if(!Array.isArray(r)||r.length<9)throw Error("请检查 K 线字段");
  const [at,open,high,low,close,volume]=r.slice(0,6).map(Number);
  return {at,v:{open,high,low,close,volume},final:r[8]==="1"};
}
return {
  async history({from,to,now},gw){
    let end=Math.min(to,Math.floor(now/3600000)*3600000);
    const out=[];
    while(end>from){
      const x=await gw.json("https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT&bar=1H&limit=100&after="+end);
      if(x.code!=="0"||!Array.isArray(x.data))throw Error("请检查历史接口 "+x.msg);
      if(!x.data.length)break;
      const prev=end;
      for(const row of x.data){
        const r=bar(row);
        if(r.final && r.at>=from && r.at<prev)out.push({...r,known:r.at+3600000});
        end=Math.min(end,r.at);
      }
      if(end>=prev)throw Error("历史翻页时间没有前移");
    }
    return out;
  },
  live(){
    const say=op=>JSON.stringify({op,args:[{channel:"candle1H",instId:params.symbol}]});
    return {url:"wss://ws.okx.com/ws/v5/business",join:say("subscribe"),leave:say("unsubscribe"),ping:"ping"};
  },
  read(text){
    if(text==="pong")return [];
    const x=JSON.parse(text);
    if(x.arg?.channel!=="candle1H"||x.arg.instId!==params.symbol||!Array.isArray(x.data))return [];
    return x.data.map(row=>({output:"candles",params,...bar(row)}));
  }
}`;

async function live(){
  const home=mkdtempSync("/tmp/gw-live-chart-");
  const build="dev";
  const kernel=openKernel({home,build,approve:async a=>
    a.module==="okx" && a.hosts.every(h=>hosts.includes(h))?"yes":"no"});
  const clients:Client[]=[];
  let term:Awaited<ReturnType<typeof openTerm>>|undefined;
  const timeout=setTimeout(()=>{term?.close();void kernel.close();},26000);
  try {
    const start=await connect({as:"start",build},{home});
    clients.push(start);
    const allow=await start.call({do:"propose",name:"okx",title:"OKX",why:"测试公开 K 线",hosts});
    if (!allow.ok) throw Error(allow.say);
    const report=await start.call({do:"write",name:"okx",manifest,code});
    if (!report.live) throw Error(JSON.stringify(report.checks));
    clients.push(await connect({as:"desk",build},{home,desk:{...fakeDesk(),async open(){return "chart";}}}));
    const feed={module:"okx",output:"candles",params};
    const panes=["candles","volume"].map(as=>({layers:[{as,feed}]}));
    const shown=await start.call({do:"show",menu:{block:"chart",title:"BTC / USDT  ·  1 小时  ·  OKX",panes}});
    term=await openTerm();
    const show=term.picture;
    let frames=0, previous=0;
    term.picture=async(bytes,w,h)=>{
      await show(bytes,w,h);
      const hash=Bun.hash.crc32(bytes);
      if (hash!==previous && kernel.modules.hub.list()[0]?.state.is==="live") frames++;
      previous=hash;
      if (frames>=4) term?.close();
    };
    await block(shown.block,build,term,"chart",home);
    if (frames<4) throw Error("请检查实时连接，未收到四张不同的图");
    console.log("OKX",report.checks.length,"项检查，实时帧",frames);
  } finally {
    clearTimeout(timeout);
    term?.close();
    for(const c of clients)c.close();
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
}

if (process.env.GW_LIVE==="1") await live();
