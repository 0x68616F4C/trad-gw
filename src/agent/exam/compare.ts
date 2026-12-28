import {units} from "../../kinds";
import type {Feed,Manifest,Item} from "../../base";
import {row} from "../../door";

export const hour=3600000;
function numeric(x:unknown){
  if(typeof x==="number"&&Number.isFinite(x))return x;
  if(typeof x==="string"&&x.trim()&&Number.isFinite(+x))return +x;
  throw Error("请检查交易所原文中的数字 "+String(x));
}
export function bar(t:unknown,o:unknown,h:unknown,l:unknown,c:unknown,v:unknown,q?:unknown):Item{
  const at=numeric(t);
  return {at,known:at+hour,v:{open:numeric(o),high:numeric(h),low:numeric(l),close:numeric(c),
    volume:numeric(v),...(q===undefined?{}:{turnover:numeric(q)})}};
}

export function decode(name:string,x:unknown){
  if(name==="hyperliquid"){
    const a=row(x);
    if(a.s!=="BTC"||a.i!=="1h"||numeric(a.T)+1!==numeric(a.t)+hour)throw Error("请核对合约和周期");
    return bar(a.t,a.o,a.h,a.l,a.c,a.v);
  }
  if(!Array.isArray(x)||x.length<8)throw Error("请核对行情数组");
  if(name==="binance"&&numeric(x[6])+1!==numeric(x[0])+hour)throw Error("请核对结束时间");
  return bar(x[0],x[1],x[2],x[3],x[4],x[5],x[7]);
}
export function packet(name:string,text:string,received:number){
  if(!text.startsWith("{"))return [];
  const a=row(JSON.parse(text));
  if(name==="okx"&&Array.isArray(a.data)&&row(a.arg).instId==="BTC-USDT"&&row(a.arg).channel==="candle1H")
    return a.data.map((x:unknown)=>{
      if(!Array.isArray(x)||!["0","1"].includes(x[8]))throw Error("请核对确认位");
      return mark(decode(name,x),x[8]==="1");
    });
  if(name==="binance"){
    const d=a.data?row(a.data):a;
    if(d.e!=="kline")return [];
    const k=row(d.k);
    if(k.s==="BTCUSDT"&&k.i==="1h"&&typeof k.x==="boolean")
      return [mark(bar(k.t,k.o,k.h,k.l,k.c,k.v,k.q),k.x)];
  }
  if(name==="hyperliquid"&&a.channel==="candle"){
    const b=decode(name,a.data);
    return [mark(b,b.known<=received)];
  }
  return [];
  function mark(b:Item,final:boolean){return final?b:{...b,known:received,final:false}}
}

export function fields(a:Item,b:Item){
  const diff=Object.keys(a.v).filter(k=>(k!=="turnover"||k in b.v)&&a.v[k]!==b.v[k]);
  if("turnover" in b.v&&!("turnover" in a.v))diff.push("turnover 无凭据");
  if(a.at!==b.at)diff.push("at");
  if((a.final!==false)!==(b.final!==false))diff.push("final");
  return diff;
}
export function compare(expected:Item[],actual:Item[]){
  const examples:unknown[]=[];
  let bad=0;
  for(let i=0;i<Math.max(expected.length,actual.length);i++){
    const a=expected[i],b=actual[i];
    const diff=a&&b?fields(a,b):["缺失或多余"];
    if(a?.known!==b?.known)diff.push("known");
    if(!diff.length)continue;
    bad++;
    if(examples.length<3)examples.push({i,diff,expected:a,actual:b});
  }
  return {count:actual.length,bad,examples};
}

// 两条连接可能在不同成交后推送。逐条用同一连接的原文判翻译，另算独立连接能否持续印证。
export function score(updates:Item[],raw:Item[],direct:Item[],since:number,end:number){
  const misses:unknown[]=[],matched:Item[]=[];
  for(const b of updates){
    const hit=raw.findLast(a=>!fields(a,b).length&&(a.final===false?Math.abs(a.known-b.known)<=1:a.known===b.known));
    if(!hit)misses.push({actual:b,nearest:raw.find(a=>Math.abs(a.known-b.known)<=1)});
    if(direct.some(a=>Math.abs(a.known-b.known)<5000&&!fields(a,b).length))matched.push(b);
  }
  function gap(items:Item[]){
    const times=[since,...items.filter(x=>x.final===false).map(x=>x.known),end];
    return Math.max(...times.slice(1).map((x,i)=>x-times[i]!));
  }
  return {ms:end-since,count:updates.length,matched:matched.length,directGap:gap(matched),
    direct:direct.length,gap:gap(updates),bad:misses.length,examples:misses.slice(0,3)};
}

export function checkUnits(feed:Feed,m:Manifest){
  const got=units(feed,()=>m),quote=m.name==="hyperliquid"?"USDC":"USDT";
  if(got.coin!=="BTC"||got.quote!==quote||got.unit!==quote)
    throw Error("请检查 symbols 和价格单位，应为 BTC / "+quote+"，实际 "+JSON.stringify(got));
  return got;
}
