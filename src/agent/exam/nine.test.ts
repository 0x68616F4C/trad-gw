import {openNet} from "../../net";
import {expect,test} from "bun:test";
import {diff,subset,missedCloses} from "./nine-check";
const x={at:10,known:10,id:"1",v:{price:8,size:1,side:"buy"}};
const y={...x,id:"2"};
test("同毫秒逐笔不能少、重复、串方向或换单位",()=>{
  expect(diff([x,y],[y,x]).bad).toBe(0);
  for(const z of [x,{...y,at:9},{...y,known:11},{...y,v:{...y.v,size:100}},{...y,v:{...y.v,side:"sell"}}])
    expect(diff([x,y],[x,z]).bad).toBeGreaterThan(0);
  expect(diff([x,y],[x]).bad).toBe(1);
  expect(diff([x],[x,x]).bad).toBe(1);
});
test("第五十档、未收盘和空值也要比",()=>{
  const a={at:5,known:5,v:{ask:Array.from({length:50},(_,i)=>[i+1,1])}};
  const b=structuredClone(a);
  b.v.ask[49]![1]=9;
  expect(diff([a],[b]).bad).toBe(1);
  expect(diff([a],[{...a,final:false}]).bad).toBe(1);
  expect(diff([a],[{...a,v:{ask:null}}]).bad).toBe(1);
});
test("保留相同时间内的每次更新，轮询窗口只检查所报的每条",()=>{
  const a={...x,final:false},b={...a,known:42};
  expect(diff([a],[b]).bad).toBe(0);
  expect(diff([a,a],[b]).bad).toBe(1);
  expect(subset([x,y],[x,x]).bad).toBe(0);
  expect(subset([x],[y]).bad).toBe(1);
});

test("短请求和长连接在批准前都到不了拨号点",async()=>{
  const seen:string[]=[];
  const net=openNet({dial(host){seen.push(host);throw Error("不应拨号")}});
  const gate={module:"a",goes:{socket:["a.example"],http:["a.example/bars"]},allowed:new Set<string>()};
  try{
    await expect(net.http(gate,{url:"https://a.example/bars"})).rejects.toThrow("批准");
    expect(()=>net.join(gate,{url:"wss://a.example/ws"},{text(){},up(){},down(){}})).toThrow("批准");
    expect(seen).toEqual([]);
  }finally{net.close()}
});

test("未收盘允许合并，收盘重复推送交付一次即可，漏收或收错要报",()=>{
  const tick={at:0,known:20,final:false,v:{close:1}};
  const close={at:0,known:60,v:{close:2}};
  expect(missedCloses([tick,close,close],[close])).toEqual([]);
  expect(missedCloses([tick,close],[tick])).toEqual([close]);
  expect(missedCloses([close],[{...close,v:{close:3}}])).toEqual([close]);
});

test("合约面值换算只容许浮点末位差",()=>{
  const a={...x,v:{...x.v,size:0.39*0.01}};
  const b={...x,v:{...x.v,size:0.0039}};
  expect(diff([a],[b]).bad).toBe(0);
  expect(diff([a],[{...b,v:{...b.v,size:0.003901}}]).bad).toBe(1);
});
