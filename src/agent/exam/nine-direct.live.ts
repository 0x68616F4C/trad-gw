import type {Item,Span} from "../../base";
import {row} from "../../door";
import {bar,hour} from "./compare";

function num(x:unknown){
  if(typeof x==="number"&&Number.isFinite(x))return x;
  if(typeof x==="string"&&x.trim()&&Number.isFinite(+x))return +x;
  throw Error("请检查官网数字 "+x);
}
function list(x:unknown):unknown[]{
  if(!Array.isArray(x))throw Error("请检查官网记录列表");
  return x;
}
async function get(url:string){
  if(process.env.GW_LIVE!=="1")throw Error("访问官网前请设 GW_LIVE=1");
  const r=await fetch(url,{signal:AbortSignal.timeout(15000),redirect:"error"});
  if(!r.ok)throw Error("请检查官网 HTTP "+r.status);
  return row(await r.json());
}
const swap="BTC-USDT-SWAP";
async function ok(path:string){
  const r=await get("https://www.okx.com/api/v5/"+path);
  if(r.code!=="0")throw Error("请核对请求 "+r.code+" "+r.msg);
  return list(r.data).map(row);
}
export function range(key:string,now:number):Span{
  const day=24*hour;
  if(key==="fear")return [Math.floor(now/day)*day-29*day,now];
  if(key==="funding")return [now-50*day,now];
  if(key==="liquidation")return [now-7*day,now];
  const width=key==="bybit"||key==="candle"?hour:300000;
  const end=Math.floor((now-120000)/width)*width;
  return [end-(width===hour?48:144)*width,end];
}
export async function direct(key:string,[from,to]:Span){
  const items:Item[]=[];
  if(key==="fear"){
    const r=await get("https://api.alternative.me/fng/?limit=35");
    for(const x of list(r.data).map(row)){
      const at=num(x.timestamp)*1000;
      items.push({at,known:at,final:at+24*hour<=to,v:{value:num(x.value)}});
    }
  }else if(key==="bybit"){
    const r=await get("https://api.bybit.com/v5/market/kline?category=spot&symbol=BTCUSDT&interval=60&limit=60&end="+(to-1));
    if(r.retCode!==0||row(r.result).symbol!=="BTCUSDT")throw Error("请核对现货品种 "+r.retMsg);
    for(const x of list(row(r.result).list)){
      const [at,o,h,l,c,v,q]=list(x);
      items.push(bar(at,o,h,l,c,v,q));
    }
  }else if(key==="funding"){
    const path="public/funding-rate-history?instId="+swap+"&limit=100&after=";
    const xs=await ok(path+to);
    while(xs.length&&num(xs.at(-1)!.fundingTime)>=from){
      const end=num(xs.at(-1)!.fundingTime);
      await Bun.sleep(550);
      const page=await ok(path+end);
      if(!page.length||num(page[0]!.fundingTime)>=end)throw Error("请核对费率历史边界");
      xs.push(...page);
    }
    for(let i=1;i<xs.length;i++){
      const x=xs[i-1]!,at=num(x.fundingTime);
      items.push({at,known:at,v:{rate:num(x.realizedRate),hours:(at-num(xs[i]!.fundingTime))/hour}});
    }
  }else if(key==="liquidation"){
    const [spec]=await ok("public/instruments?instType=SWAP&instId="+swap);
    if(spec?.ctValCcy!=="BTC")throw Error("请核对合约面值币种");
    await Bun.sleep(350);
    for(const g of await ok("public/liquidation-orders?instType=SWAP&state=filled&instFamily=BTC-USDT")){
      if(g.instId!==swap)continue;
      for(const x of list(g.details).map(row)){
        const at=num(x.ts);
        items.push({at,known:at,v:{side:x.posSide,price:num(x.bkPx),size:num(x.sz)*num(spec.ctVal)}});
      }
    }
  }else{
    const flow=key==="flow";
    for(let end=to;end>from;){
      const r=await get("https://www.okx.com/api/v5/rubik/stat/"+(flow?"taker-volume-contract":"contracts/long-short-account-ratio-contract")
        +"?instId="+swap+"&period=5m&limit=100&end="+end+(flow?"&unit=0":""));
      if(r.code!=="0")throw Error("请核对统计接口 "+r.code+" "+r.msg);
      const prev=end;
      for(const x of list(r.data)){
        const [t,a,b]=list(x),at=num(t);
        if(at>=prev)continue;
        end=Math.min(end,at);
        items.push({at,known:at+300000,v:flow?{buy:num(b),sell:num(a)}:{value:num(a)}});
      }
      if(end===prev)throw Error("请检查统计历史边界");
      if(end>from)await Bun.sleep(550);
    }
  }
  return items.filter(x=>x.at>=from&&x.at<to).sort((a,b)=>a.at-b.at);
}

// 按官网原文单独解码，同一次推送才能逐档、逐次核对。
export function unpack(key:string,text:string):Item[]{
  if(!text.startsWith("{"))return [];
  const m=row(JSON.parse(text));
  if(key==="hyper"&&m.channel==="l2Book"){
    const x=row(m.data),at=num(x.time);
    if(x.coin!=="BTC")throw Error("请核对盘口品种");
    const [bid,ask]=list(x.levels).map(xs=>list(xs).map(row).map(p=>[num(p.px),num(p.sz)]));
    return [{at,known:at,v:{bid,ask}}];
  }
  if(key==="bybit"&&m.topic==="kline.60.BTCUSDT"){
    return list(m.data).map(row).map(x=>{
      const b=bar(x.start,x.open,x.high,x.low,x.close,x.volume,x.turnover);
      return {...b,final:x.confirm===true};
    });
  }
  return [];
}

export async function minuteCloses(){
  const r=await get("https://www.okx.com/api/v5/market/candles?instId=ETH-USDT&bar=1m&limit=10");
  if(r.code!=="0")throw Error("请核对分钟线接口 "+r.msg);
  return list(r.data).map(list).filter(x=>x[8]==="1").map(x=>{
    const b=bar(x[0],x[1],x[2],x[3],x[4],x[5],x[7]);
    return {...b,known:b.at+60000};
  });
}

export async function trades(xs:Item[]){
  const first=BigInt(xs[0]!.id!),last=BigInt(xs.at(-1)!.id!);
  const rows:Item[]=[];
  for(let end=last+1n;end>first;){
    const page=await ok("market/history-trades?instId=BTC-USDT&type=1&limit=100&after="+end);
    if(!page.length)throw Error("请稍后再核对成交历史");
    for(const x of page){
      if(typeof x.tradeId!=="string"||x.instId!=="BTC-USDT"||BigInt(x.tradeId)>=end)throw Error("请检查成交编号和顺序");
      const at=num(x.ts);
      end=BigInt(x.tradeId);
      if(end>=first)rows.push({id:x.tradeId,at,known:at,v:{price:num(x.px),size:num(x.sz),side:x.side}});
    }
    if(end>first)await Bun.sleep(450);
  }
  return rows.reverse();
}
