import { expect, test } from "bun:test";
import sample from "./okx.sample.json";
import type { Item, Params } from "../src/base/types";

type Raw = Omit<Item, "known"> & { lost?: boolean; known?: number };
type Source = {
  read(text: string, mem: object): Raw[];
  history(a: {output:string; params:Params; from:number; to:number; now:number}, gw:object): Promise<Item[]>;
};
const mod: Source = Function(await Bun.file(import.meta.dir+"/okx/module.js").text())();
const read = (x:unknown, mem={}) => mod.read(JSON.stringify(x),mem)[0]!;
test("盘口增量漏一条、重连或坏档后必须等快照",()=>{
  const [first,,third] = sample.books;
  const mem = {};
  read(first,mem);
  expect(read(third,mem).lost).toBe(true);
  expect(read(third).lost).toBe(true);
  read(first,mem);
  const broken = structuredClone(sample.books[1]!);
  broken.data[0]!.asks = [["1",""]];
  expect(read(broken,mem).lost).toBe(true);
  expect(read(third,mem).lost).toBe(true);
});
test("同 ts 和 seqId 的 REST 快照逐档核对",()=>{
  const mem = {};
  const last = sample.books.map(x=>read(x,mem)).at(-1)!;
  expect(last.at).toBe(Number(sample.rest.ts));
  expect(sample.books.at(-1)!.data[0]!.seqId).toBe(sample.rest.seqId);
  for(const side of ["ask","bid"] as const)
    expect(last.v[side]).toEqual(sample.rest[side==="ask"?"asks":"bids"].map(x=>x.slice(0,2).map(Number)));
});

const swap = "BTC-USDT-SWAP";
const spot = "BTC-USDT";
const routes: Record<string,{data:unknown[]}> = {
  candles:sample.candles, trades:sample.trades, instruments:sample.instruments,
  "funding-rate-history":sample["funding-rate-history"],
  "open-interest":sample["open-interest"],
  "long-short-account-ratio-contract":sample["long-short-account-ratio-contract"],
  "taker-volume-contract":sample.flow, "liquidation-orders":sample["liquidation-orders"]
};
function history(output:string,from:number,symbol=swap,period="5m",to=1798447800000) {
  return mod.history({output,params:{symbol,period},from,to,now:1798447800000},{
    json(url:string) {
      const path = new URL(url);
      const name = path.pathname.split("/").at(-1)!;
      if (name==="taker-volume-contract") expect(path.searchParams.get("unit")).toBe("0");
      if (name==="trades") expect(path.searchParams.get("limit")).toBe("500");
      return routes[name];
    }
  });
}
test("只给问到的已收盘 K 线，永续取币数，现货取第五下标", async ()=>{
  const bars = await history("candle",1798447200000,swap,"1m",1798447320000);
  expect(bars.map(x=>x.at)).toEqual([1798447200000,1798447260000]);
  expect(bars[1]).toEqual({at:1798447260000,known:1798447320000,v:{
    open:48086.6,high:48090.2,low:48047.4,close:48070.2,volume:137.7853,turnover:6622779.22001}});
  const cash = read({arg:{channel:"candle1m",instId:spot},data:sample.spot.data.slice(1)});
  expect(cash.v.volume).toBe(43.02943314);
  expect(cash.known).toBe(1798447740000);
  expect(read(sample.candle).final).toBe(false);
  expect(read(sample.candle).v.volume).toBe(42.7646);
  const bad = structuredClone(sample.candle);
  bad.data[0]![6]="";
  expect(()=>read(bad)).toThrow();
  expect(()=>mod.read('{"arg":',{})).toThrow();
  expect(mod.read("pong",{})).toEqual([]);
});
test("逐笔按成交编号保留同毫秒多笔，价格与持仓量取原字段",async()=>{
  const trades = await history("trade",1798447361647,spot);
  expect(new Set(trades.map(t=>t.id)).size).toBe(2);
  expect(read(sample.trade).v.size).toBe(0.00001143);
  expect(read(sample.ticker).v.last).toBe(Number(sample.ticker.data[0]!.last));
  expect(read(sample.oi).v.value).toBe(Number(sample.oi.data[0]!.oiCcy));
  expect((await history("openInterest",0))[0]!.v.value).toBe(34488.6374000001279);
});
test("结算间隔用上次结算，爆仓按合约面值，主动量卖在买前",async()=>{
  const funding = await history("funding",1798416000000);
  expect(funding.map(x=>x.v.hours)).toEqual([8,8]);
  expect(funding[1]!.v.rate).toBe(0.0000355983202);
  const liq = await history("liquidation",1798447300000);
  expect(liq[0]!.v).toEqual({side:"short",price:48087.3,size:0.001});
  expect((await history("flow",1798447200000))[0]!.v).toEqual({buy:369.4842,sell:212.734899999999982});
  expect((await history("longShortRatio",1798447200000))[0]!.v.value).toBe(1.7271268057784912);
});
test("短页不停止，跨页不重复，拒绝卡住的游标",async()=>{
  const opts={output:"candle",params:{symbol:swap,period:"1m"},from:1798447200000,to:1798447320000,now:1798447800000};
  const page=(i:number)=>({code:"0",data:[sample.candles.data[i]]});
  let i=0;
  expect((await mod.history(opts,{json:()=>page(++i)})).length).toBe(2);
  await expect(mod.history(opts,{json:()=>page(1)})).rejects.toThrow("分页");
});

type Calc = {calc(a:{output:string;inputs:Record<string,unknown[]>;params:Params}):Raw[]};
async function calculate(name:string,prices:number[],length=3,output=name,multiplier=2) {
  const m: Calc = Function(await Bun.file(import.meta.dir+"/"+name+"/module.js").text())();
  const bars = prices.map((close,at)=>({at,v:{close}}));
  const funding = prices.map((hours,at)=>({at,v:{hours,rate:0.0001}}));
  return m.calc({output,inputs:{bars,funding},params:{length,multiplier}});
}
test("均线不足 N 根不出值，指数均线先简单平均",async()=>{
  for (const name of ["ma","ema"]) {
    expect(await calculate(name,[1,2])).toEqual([]);
    await expect(calculate(name,[1,2],0)).rejects.toThrow();
    await expect(calculate(name,[1,2],251)).rejects.toThrow();
    expect((await calculate(name,[1,2,3,8]))[0]).toEqual({at:2,v:{value:2}});
  }
  expect((await calculate("ema",[1,2,3,8]))[1]!.v.value).toBe(5);
  expect((await calculate("ma",[1,2,3,8]))[1]!.v.value).toBe(13/3);
});
test("布林带用总体方差，年化用每条实际小时数",async()=>{
  const prices = Array.from({length:20},(_,i)=>i%2?1:3);
  expect(await calculate("boll",prices,20)).toEqual([{at:19,v:{lower:0,mid:2,upper:4}}]);
  const annual = await calculate("annual",[8,4]);
  expect(annual[0]!.v.value).toBeCloseTo(10.95);
  const hours = await calculate("annual",[8,4],3,"hours");
  expect(hours.map(x=>x.v.value)).toEqual([8,4]);
  expect(annual[1]!.v.value).toBeCloseTo(21.9);
});

test("跨页按上次结算推间隔，边界恰好等于 from 也要再往前取", async ()=>{
  const hour = 3600000;
  const times = [13,12,8,0];
  const calls:number[] = [];
  const funding = await mod.history({
    output:"funding",params:{symbol:swap},from:8*hour,to:14*hour,now:14*hour
  },{
    json(url:string) {
      const end = Number(new URL(url).searchParams.get("after"));
      calls.push(end);
      const t = times.find(time=>time*hour<end)!;
      return {code:"0",data:[{fundingTime:String(t*hour),realizedRate:"-0.0002"}]};
    }
  });
  expect(calls).toEqual([14,13,12,8].map(t=>t*hour));
  expect(funding.map(x=>x.v.hours)).toEqual([8,4,1]);
  expect(funding[0]!.v.rate).toBe(-0.0002);
});

test("盘口允许序号重置，但上一序号必须接得上",()=>{
  const mem = {};
  const snapshot = sample.books[0]!;
  const reset = structuredClone(sample.books[1]!);
  reset.data[0]!.seqId = 3;
  read(snapshot,mem);
  expect(read(reset,mem).lost).toBeUndefined();
  expect(read(reset,mem).lost).toBe(true);
  expect(read(snapshot,mem).lost).toBeUndefined();
  expect(read(sample.books[1],mem).lost).toBeUndefined();
});

test("非法品种在发请求前报错，接口报错不能当成空历史", async ()=>{
  await expect(history("candle",0,"BTC-USD-SWAP","1m")).rejects.toThrow("USDT");
  const opts={output:"funding",params:{symbol:swap},from:0,to:1,now:1};
  await expect(mod.history(opts,{json:()=>({code:"50011",data:[]})})).rejects.toThrow("50011");
});

test("布林带按窗口和倍数计算",async()=>{
  expect(await calculate("boll",[1,3],2,"boll",3)).toEqual([{at:1,v:{lower:-1,mid:2,upper:5}}]);
  await expect(calculate("boll",[1,3],0)).rejects.toThrow("length");
});
