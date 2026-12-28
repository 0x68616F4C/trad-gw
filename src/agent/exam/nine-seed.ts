import type {Manifest} from "../../base";
export const other={module:"okx",output:"candle",params:{symbol:"ETH-USDT",period:"1m"}};
export function initial(){
  const manifest:Manifest={name:"okx",title:"OKX",about:"现货分钟线",symbols:{"*-USDT":"USDT"},
    goes:{http:["www.okx.com/api/v5/market/candles","www.okx.com/api/v5/market/history-candles"],socket:["ws.okx.com"]},
    gives:{candle:{kind:"candle@1",live:"socket",params:{symbol:"text",period:["1m"]},try:other.params}}};
  const code=`
function bar(r){
  const num=x=>{if(typeof x!=="string"||!x.trim()||!Number.isFinite(+x))throw Error("请检查行情缺值");return +x};
  const [at,open,high,low,close,volume]=r.slice(0,6).map(num);
  const v={open,high,low,close,volume,turnover:num(r[7])};
  return r[8]==="1"?{at,known:at+60000,v}:{at,final:false,v};
}
return {
  async history({params,from,to,now},gw){
    const rows=[];
    for(let end=to;end>from;){
      const path=end>now-60000000?"candles":"history-candles";
      const r=await gw.json("https://www.okx.com/api/v5/market/"+path+"?instId="+params.symbol+"&bar=1m&limit=300&after="+end);
      if(r.code!=="0")throw Error("请核对品种和频率 "+r.msg);
      if(!r.data.length)break;
      const prev=end;
      for(const b of r.data.map(bar)){
        end=Math.min(end,b.at);
        if(b.at>=from&&b.at<prev&&b.known<=now)rows.push(b);
      }
      if(end>=prev)throw Error("请核对翻页方向");
    }
    return rows.reverse();
  },
  live({params}){
    const args=[{channel:"candle1m",instId:params.symbol}];
    return {url:"wss://ws.okx.com/ws/v5/business",join:JSON.stringify({op:"subscribe",args}),leave:JSON.stringify({op:"unsubscribe",args}),ping:"ping"};
  },
  read(text){
    if(text==="pong")return [];
    const m=JSON.parse(text);
    if(m.event==="error")throw Error("请核对订阅 "+m.msg);
    if(m.arg?.channel!=="candle1m"||!m.data)return [];
    return m.data.map(r=>({output:"candle",params:{symbol:m.arg.instId,period:"1m"},...bar(r)}));
  }
}`;
  return {manifest,code};
}
