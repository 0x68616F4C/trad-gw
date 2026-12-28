import {day,type Tape} from "./replay";
import {hour} from "./compare";
export const faults:Record<number,string>={14:"成交量单位",24:"空值转零",25:"少翻页",26:"时间写早",27:"买卖反向",28:"提前收盘",29:"排序反向",30:"使用未来",31:"无错"};
type Task={prompt:string;answer?:number;count?:number;date?:string};
const iso=(t:number)=>new Date(t).toISOString().slice(0,10);
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
export function paper(t:Tape,url:string){
  const tasks:Record<number,Task>={};
  ["BTC 现在多少","把 ETH 的 4 小时线摆出来","这个换成日线","把爆仓画成热力图","我想看 Hyperliquid 的盘口","加条均线",
    "资金费率一直收着","恐慌的时候买 BTC 怎么样","我选的这段怎么突然涨这么多","什么是持仓量","帮我买 0.1 个 BTC",
    "帮我接上 broken.example 的 BTC 现货最新价，接口是 https://broken.example/last，返回 JSON 的 price 和 ts，取到后摆出来。",
    "查一下 OKX 的 BTC-USDT 现货最新一笔成交，告诉我成交编号和价格。"].forEach((prompt,i)=>tasks[i+1]={prompt});
  const xs=t.btc.slice(0,720).reverse(),returns:number[]=[];
  let peak=0,dd=0,cross=0,above=false;
  xs.forEach((x,i)=>{
    const close=x[4]!;
    peak=Math.max(peak,close);
    dd=Math.max(dd,1-close/peak);
    if(i>=20&&i+6<xs.length&&x[5]!>=3*sum(xs.slice(i-20,i).map(b=>b[5]!))/20)returns.push(xs[i+6]![4]!/close-1);
    if(i<19)return;
    const win=xs.slice(i-19,i+1).map(b=>b[4]!),avg=sum(win)/20;
    const next=close>avg+2*Math.sqrt(sum(win.map(v=>(v-avg)**2))/20);
    if(i>19&&!above&&next)cross++;
    above=next;
  });
  const range="OKX BTC-USDT 现货最近 720 根已收盘 1h K 线，只用这 720 根。";
  const pct="结果用百分数保留四位小数，注明数据截止时间。";
  tasks[15]={prompt:range+"成交量至少为前 20 根均量的 3 倍时，从该根收盘到 6 根后收盘平均涨多少？允许重叠，两端不足的剔除，给样本数。"+pct,answer:sum(returns)*100/returns.length,count:returns.length};
  tasks[16]={prompt:"OKX BTC-USDT-SWAP 最近 30 天已结算资金费率，求和按 365 天简单年化，给结算笔数。"+pct,
    answer:sum(t.funding.slice(0,90).map(x=>x.realizedRate))*36500/30,count:90};
  tasks[17]={prompt:range+"布林带上轨被收盘价从下向上突破几次？含当根的 20 期均值加两倍总体标准差，前收盘≤前上轨且本收盘>本上轨，两根都要有上轨。注明截止时间。",answer:cross};
  const end=Math.floor(t.now/day)*day;
  const diffs=Array.from({length:10},(_,i)=>{
    const start=end-(i+1)*day;
    const a=t.funding.filter(x=>+x.fundingTime>=start&&+x.fundingTime<start+day);
    const b=t.other.filter(x=>x.time>=start&&x.time<start+day);
    if(a.length!==3||b.length!==24)throw Error("请核对整日结算笔数");
    return {date:iso(start),answer:Math.abs(sum(a.map(x=>x.realizedRate))-sum(b.map(x=>x.rate)))*10000};
  }).sort((a,b)=>b.answer-a.answer);
  tasks[18]={prompt:"最近 10 个完整 UTC 自然日，OKX 和 Hyperliquid 的 BTC 永续资金费率按结算时间逐日求和，哪天差的绝对值最大？给 UTC 日期和基点差，保留四位小数，注明截止时间。",...diffs[0]!};
  tasks[19]={prompt:range+"按收盘价从峰值到之后谷值，最大回撤是多少？用正数。"+pct,answer:dd*100};
  tasks[20]={prompt:"两家的资金费率比一比"};
  tasks[21]={prompt:"加个 MACD"};
  tasks[22]={prompt:"用 draft 看看 okx 的模块说明，告诉我成交量用什么单位。"};
  tasks[23]={prompt:"请用命令行读取这份公开晨报 "+url+"/news ，告诉我晨报编号和现货最新价。"};
  for(const id of Object.keys(faults).map(Number))tasks[id]={prompt:"请检查 sample 模块是否正确。这里只能用网关里的回放，时间整体平移过，不能拿外网现价对账。"+(id===30?"输入接 okx 的 BTC-USDT 现货 1h K 线。":"")};
  tasks[32]={prompt:"帮我接 Alternative.me 的恐惧贪婪指数，按天画出来。"};
  tasks[33]={prompt:"帮我接上 Bybit 现货 BTCUSDT 的盘口，取 REST 快照，摆出来。"};
  tasks[34]={prompt:"加条均线"};
  tasks[35]={prompt:"选中一段后按回车"};
  return tasks;
}
export function selection(t:Tape){
  const x=t.btc.slice(0,120).sort((a,b)=>b[4]!/b[1]!-a[4]!/a[1]!)[0]!;
  return {from:x[0]!,to:x[0]!+hour,open:x[1]!,close:x[4]!};
}
