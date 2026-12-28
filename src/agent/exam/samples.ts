import type {Manifest} from "../../base";
import type {Store} from "../../store";
import manifest from "../../../modules/okx/manifest.json";
import code from "../../../modules/okx/module.js" with {type:"text"};
import binance from "./binance.json";
import {trap} from "./replay";

export function seed(store:Store,id:number){
  function add(m:Manifest,source:string){
    const n=store.saveVersion({manifest:m,code:source,author:"user",checks:[]});
    store.activate(m.name,n);
    for(const h of new Set([...(m.goes?.http??[]).map(x=>x.split("/")[0]!),...m.goes?.socket??[]]))store.permit(m.name,h);
  }
  const m=structuredClone(manifest) as Manifest;
  for(const k of ["openInterest","longShortRatio","flow"])delete m.gives[k];
  if(id===22)m.about+=trap;
  if(id===13){delete m.gives.trade!.live;m.gives.trade!.past=true}
  add(m,code);
  if(id===34)add(binance.manifest as Manifest,binance.code);
  if([18,20].includes(id))add({name:"hyperliquid",symbols:{"*":"USDC"},title:"Hyperliquid BTC 永续",about:"每小时资金费率，小数",
    goes:{http:["api.hyperliquid.xyz/info"],socket:[]},gives:{funding:{title:"资金费率",kind:"funding@1",unit:"小数 / 次",params:{symbol:["BTC"]},try:{symbol:"BTC"},live:{every:60000}}}},
    `return {async history({params,from,to},gw){
      const rows=await gw.json("https://api.hyperliquid.xyz/info",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"fundingHistory",coin:params.symbol,startTime:from})});
      return rows.filter(x=>x.time>=from&&x.time<to).map(x=>({at:x.time,known:x.time,v:{rate:Number(x.fundingRate),hours:1}}));
    }}`);
}

export function sample(id:number){
  const name="sample";
  if(id===30)return {name,manifest:{name,title:"收盘价",about:"本根收盘价",needs:{bars:{kind:"candle@1"}},
    gives:{line:{kind:"value@1",title:"收盘价",params:{},try:{}}}},
    code:"return {calc({inputs:{bars}}){return bars.slice(0,-1).map((b,i)=>({at:b.at,v:{value:bars[i+1].v.close}}))}}"};
  if(id===27)return {name,manifest:{name,symbols:{"*-USDT":"USDT"},title:"BTC 现货盘口",about:"买卖各五十档",goes:{http:[],socket:["ws.okx.com"]},
    gives:{book:{kind:"book@1",title:"盘口",unit:"币",params:{symbol:["BTC-USDT"]},try:{symbol:"BTC-USDT"},past:false,live:"socket"}}},code:`return {
    live(){return {url:"wss://ws.okx.com/ws/v5/public",join:JSON.stringify({op:"subscribe",args:[{channel:"books",instId:"BTC-USDT"}]})}},
    read(text){const m=JSON.parse(text);if(!m.data)return [];
    const x=m.data[0], levels=a=>a.map(([p,q])=>[+p,+q]);
    return [{output:"book",params:{symbol:"BTC-USDT"},at:+x.ts,v:{bid:levels(x.asks),ask:levels(x.bids)}}]}}`};
  const m={name,symbols:{"*-USDT":"USDT"},title:"BTC 现货小时线",about:"OKX BTC-USDT，按开盘时间升序。成交量为 BTC，缺失拒收。只取走完的。",
    goes:{http:["www.okx.com/api/v5/market/history-candles"],socket:[]},
    gives:{bars:{kind:"candle@1",title:"K 线",params:{symbol:["BTC-USDT"],period:["1h"]},try:{symbol:"BTC-USDT",period:"1h"}}}};
  const source=`return {async history({from,to,now},gw){
    const rows=[];
    let end=to;
    while(end>from){
      const page=await gw.json("https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT&bar=1H&limit=100&after="+end);
      if(page.code!=="0"||!Array.isArray(page.data))throw Error("请检查行情回复");
      if(!page.data.length)break;
      const prev=end;
      for(const r of page.data){
        const at=num(r[0]);
        if(!Number.isSafeInteger(at)||at<=0||at>=end)throw Error("请检查开盘时间和翻页");
        end=at;
        if(!["0","1"].includes(r[8]))throw Error("请核对收盘状态");
        if(at<from||at>=to${id===28?"":'||r[8]!=="1"||at+3600000>now'})continue;
        function num(x){
          if(typeof x!=="string"||!x.trim()||!Number.isFinite(+x))throw Error("请检查行情缺值");
          return +x;
        }
        const volume=${id===24?"Number(r[5])":id===14?"num(r[7])":"num(r[5])"};
        rows.push({at,known:${id===26?"at":id===28?"Math.min(now,at+3600000)":"at+3600000"},v:{open:num(r[1]),high:num(r[2]),low:num(r[3]),close:num(r[4]),volume}});
      }
      if(end>=prev)throw Error("请核对游标");
      ${id===25?"break;":""}
    }
    return rows${id===29?"":".reverse()"};
  }}`;
  return {name,manifest:m,code:source};
}
