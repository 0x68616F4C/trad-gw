import { track } from "./track";
import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { book, table, dark, light, type List } from "./index";

function read(paint:typeof table, scene:List) {
  const ctx=createCanvas(scene.w,scene.h).getContext("2d");
  const rows:{label:string;x:number;y:number;ink:unknown}[]=[];
  const bars:number[]=[];
  const fill=ctx.fillRect.bind(ctx);
  ctx.fillRect=(x,y,w,h)=>{
    if(ctx.globalAlpha<1)bars.push(w);
    fill(x,y,w,h);
  };
  ctx.fillText=(label,x,y)=>{rows.push({label,x,y,ink:ctx.fillStyle});};
  const range=paint(ctx,scene);
  return {range,rows,bars,labels:rows.map(r=>r.label)};
}

const scene:List={w:560,h:720,ratio:2,theme:dark,title:"市场",state:{tone:"live",text:"实时"},
  offset:0,fields:["price","size","side"],items:[]};

test("盘口居中，买卖共用累计尺度，滚动保留前档累计和最优价差",()=>{
  const ask=Array.from({length:12},(_,i)=>[101.5+i,1]);
  const bid=ask.map((_,i)=>[100-i,2]);
  const data={...scene,items:[{at:1,known:1,v:{ask,bid}}]};
  const a=read(book,data);
  expect(a.bars.length).toBeGreaterThanOrEqual(10);
  expect(Math.max(...a.bars)).toBeCloseTo(248);
  expect(Math.min(...a.bars)).toBeCloseTo(248/a.bars.length,0);
  expect(a.labels.indexOf("101.5")).toBeLessThan(a.labels.indexOf("100.0"));
  const end=read(book,{...data,offset:99});
  expect(end.range.offset).toBe(end.range.max);
  expect(end.labels).toContain("24");
  expect(end.labels).toContain("1.5");
  expect(end.labels).toContain("1.49%");
  expect(end.labels).not.toContain("100.0");
  expect(read(book,scene).labels).toContain("尚未收取");
});

test("成交按时间倒序，窄屏保留方向，停更时去色，滚到底可见最旧一条",()=>{
  const items=Array.from({length:50},(_,at)=>({at,known:at,v:{price:1000+at/10,size:at,side:at%2?"buy":"sell"}}));
  const a=read(table,{...scene,items});
  expect(a.labels).toContain("方向");
  expect(a.labels.indexOf("1,004.9")).toBeLessThan(a.labels.indexOf("1,004.8"));
  expect(a.rows.find(r=>r.label==="买入")?.ink).toBe(dark.up);
  const z=read(table,{...scene,items,theme:light,offset:200,state:{tone:"stale",text:"停在 10:20:30"}});
  expect(z.labels).toContain("1,000.0");
  expect(z.labels).toContain("停在 10:20:30");
  expect(z.rows.find(r=>r.label==="卖出")?.ink).toBe(light.muted);
  expect(read(table,{...scene,items:[]}).range.max).toBe(0);
});

test("盘口局部重画与整图一致，切换深度、变更买一卖一、同宽数字和断流不残留",()=>{
  for(const [w,h] of [[546,805],[1200,1400]] as const) compare(w,h);
});

function compare(w:number,h:number) {
  const full=createCanvas(w,h);
  const t=track(createCanvas(w,168),2);
  const bytes=Buffer.alloc(w*h*4);
  const ask=Array.from({length:25},(_,i)=>[48132.8+i,0.13456278]);
  const bid=ask.map((_,i)=>[48132.7-i,0.01235678]);
  for(let i=0;i<12;i++){
    ask[0]![1]=0.12123456+i/10000;
    if(i===6)ask.splice(2,1);
    if(i===7)bid[2]![1]=0.99876543;
    bid[1]![1]=0.01235678+i/10000;
    const s={...scene,w,h,offset:i>7?5:0,items:[{at:1,known:1,v:{ask,bid}}]};
    if(i===10)s.state={tone:"stale",text:"停在 12:00:00"};
    book(t.pen,s);
    expect(t.render(bytes,w,h).length).toBeLessThanOrEqual(3);
    book(full.getContext("2d"),s);
    expect(bytes.equals(full.data()),"第 "+i+" 帧").toBe(true);
  }
}

test("单位跟随品种，历史点为灰色，只有实时点为绿色",()=>{
  const t={...scene,w:1200,units:{amount:"ETH",size:"ETH",price:"USDT"}};
  expect(read(book,t).labels).toContain("累计 (ETH)");
  expect(read(table,t).labels).toContain("数量 (ETH)");
  expect(read(table,t).labels).toContain("价格 (USDT)");
  for(const text of ["历史","实时"]) {
    const ctx=createCanvas(t.w,t.h).getContext("2d");
    const dots:unknown[]=[];
    ctx.fill=()=>{dots.push(ctx.fillStyle);};
    book(ctx,{...t,state:{tone:"live",text}});
    expect(dots).toEqual([text==="历史"?dark.muted:dark.up]);
  }
});

test("交叉盘价差显示负百分比",()=>{
  const labels=read(book,{...scene,items:[{at:1,known:1,v:{ask:[[99,1]],bid:[[101,1]]}}]}).labels;
  expect(labels).toContain("-2.00%");
});

test("矮盘口减少档数，数字行高不小于字体",()=>{
  const ask=Array.from({length:8},(_,i)=>[101+i,1]);
  const bid=ask.map((_,i)=>[100-i,2]);
  const {rows}=read(book,{...scene,h:420,items:[{at:1,known:1,v:{ask,bid}}]});
  const ys=[...new Set(rows.filter(r=>r.y>76).map(r=>r.y))].sort((a,b)=>a-b);
  expect(ys.length).toBeGreaterThanOrEqual(5);
  for(let i=1;i<ys.length;i++)expect(ys[i]!-ys[i-1]!).toBeGreaterThanOrEqual(13);
});
