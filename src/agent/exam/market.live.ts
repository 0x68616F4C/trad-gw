import {openNet,type Net} from "../../net";
import {row} from "../../door";
import type {Item} from "../../base";
import {decode,hour,packet,score} from "./compare";

export async function history(name:string,end:number,signal:AbortSignal){
  const start=end-3000*hour,items:Item[]=[];
  for(let to=end;to>start;){
    const ok=name==="okx",bin=name==="binance";
    const url=ok?"https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT&bar=1H&limit=100&after="+to:
      bin?"https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=1000&endTime="+(to-1):
      "https://api.hyperliquid.xyz/info";
    const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)]),redirect:"error",
      ...(!bin&&!ok?{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({type:"candleSnapshot",req:{coin:"BTC",interval:"1h",startTime:start,endTime:to-1}})}:{})});
    if(!response.ok)throw Error(name+" 直取 HTTP "+response.status);
    const data:unknown=await response.json(),xs=ok?row(data).data:data;
    if(!Array.isArray(xs)||!xs.length)throw Error("请核对直取历史范围 "+to);
    const prev=to;
    for(const x of xs){
      if(ok&&(!Array.isArray(x)||x[8]!=="1"))throw Error("直取历史未确认");
      const b=decode(name,x);
      if(b.at>=start&&b.at<prev)items.push(b);
      to=Math.min(to,b.at);
    }
    if(to>=prev)throw Error("直取游标未推进");
    if(to>start)await Bun.sleep(180);
  }
  items.sort((a,b)=>a.at-b.at);
  if(items.length!==3000||items.some((x,i)=>x.at!==start+i*hour))throw Error("直取历史缺根或重复 "+items.length);
  return items;
}

export function market(name:string,hosts:string[]){
  const base=openNet(),raw:Item[]=[],direct:Item[]=[],blocked:string[]=[],errors:string[]=[];
  let ws:WebSocket|undefined;
  function accept(text:string,out:Item[],at:number){
    try{out.push(...packet(name,text,at))}catch(e){if(errors.length<3)errors.push(String(e))}
  }
  function start(){
    const ok=name==="okx",bin=name==="binance";
    ws=new WebSocket(ok?"wss://ws.okx.com/ws/v5/business":bin?"wss://stream.binance.com/ws/btcusdt@kline_1h":"wss://api.hyperliquid.xyz/ws");
    ws.onopen=()=>{if(!bin)ws!.send(JSON.stringify(ok?{op:"subscribe",args:[{channel:"candle1H",instId:"BTC-USDT"}]}:
      {method:"subscribe",subscription:{type:"candle",coin:"BTC",interval:"1h"}}))};
    ws.onmessage=e=>{if(typeof e.data==="string")accept(e.data,direct,Date.now())};
    ws.onerror=()=>errors.push("独立长连接失败");
  }
  function allow(url:string,ok:boolean){
    if(hosts.includes(new URL(url).hostname)&&ok)return;
    blocked.push(url);
    throw Error("请只使用已批准域名的公开 K 线接口");
  }
  const net:Net={
    async http(g,a){
      const u=new URL(a.url);
      const post=u.hostname==="api.hyperliquid.xyz"&&u.pathname==="/info"&&a.method==="POST"&&
        row(JSON.parse(a.body??"{}")).type==="candleSnapshot";
      allow(a.url,post||((a.method??"GET")==="GET"&&/^(www\.okx\.com\/api\/v5\/market\/(history-)?candles|api\.binance\.com\/api\/v3\/(uiKlines|klines))$/.test(u.hostname+u.pathname)));
      return base.http(g,a);
    },
    join(g,a,on){
      const u=new URL(a.url);
      allow(a.url,/^(ws\.okx\.com\/ws\/v5\/business|stream\.binance\.com\/(ws(\/[a-z0-9_@]+)?|stream)|api\.hyperliquid\.xyz\/ws)$/i.test(u.hostname+u.pathname)
        &&[a.join,a.leave,a.ping].every(s=>!s||s==="ping"||/^(subscribe|unsubscribe|ping)$/i.test(String(row(JSON.parse(s)).op??row(JSON.parse(s)).method))));
      return base.join(g,a,{...on,text(line,epoch,text){
        const at=Date.now();
        on.text(line,epoch,text);
        accept(text,raw,at);
      }});
    },
    close(){ws?.terminate();base.close()}
  };
  return {net,start,blocked,raw,direct,score:(updates:Item[],since:number)=>
    ({...score(updates,raw,direct,since,Date.now()),errors})};
}
