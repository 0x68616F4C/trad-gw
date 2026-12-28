import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { dark, draw, type Scene } from "./index";
import { prepare } from "./layers";
import { compact, format, trim, times } from "./scale";

const items=[0,2000].map(at=>({at,known:at+1000,v:{open:10,high:15,low:5,close:12,volume:1}}));
const layer={as:"candles" as const,name:"测试",unit:"元",period:1000,items,covers:[[0,4000] as [number,number]]};
const scene:Scene={w:800,h:400,ratio:1,title:"",theme:dark,state:{tone:"live",text:"实时"},
  panes:[{layers:[layer]}],marks:[],view:{from:0,to:4000}};

test("空一根时影线仍落在真实周期中心，空处没有读数",()=>{
  const canvas=createCanvas(scene.w,scene.h);
  const layout=draw(canvas.getContext("2d"),scene);
  const pixel=(t:number)=>canvas.data().subarray((100*scene.w+Math.floor(layout.xOf(t)))*4).toString("hex",0,3);
  expect(pixel(500)).toBe(dark.up.slice(1));
  expect(pixel(2500)).toBe(dark.up.slice(1));
  expect(prepare(layer,scene.view,layout.xOf,1,1000).read).toBeUndefined();
});
test("窗口裁掉左右半根时仍按原周期读数",()=>{
  const view={from:250,to:2750};
  const data=prepare(layer,view,t=>t,1,400);
  expect(data.read?.at).toBe(0);
  expect(data.center(2000)).toBe(2500);
  expect(prepare(layer,view,t=>t,1,2750).read).toBeUndefined();
});
test("科学计数的指数尾零不能被删除，微小负值不能变零",()=>{
  expect(Number(trim(format(1.25e30,2)))).toBe(1.25e30);
  expect(Number(compact(-1.25e-25))).toBe(-1.25e-25);
});
test("合法极值的纵坐标必须有限且正高负低",()=>{
  const canvas=createCanvas(scene.w,scene.h);
  const ctx=canvas.getContext("2d"),rect=ctx.fillRect.bind(ctx);
  const heights:number[]=[];
  ctx.fillRect=(x,y,w,h)=>{
    if(ctx.fillStyle===dark.down||ctx.fillStyle===dark.up) heights.push(h);
    rect(x,y,w,h);
  };
  draw(ctx,{...scene,panes:[{layers:[{...layer,as:"bars",items:items.map((row,i)=>({...row,v:{value:i?1e308:-1e308}}))}]}]});
  expect(heights).toHaveLength(2);
  expect(heights[0]).toBeGreaterThan(100);
  expect(heights[1]).toBeLessThan(-100);
});

test("同价的未收盘和收盘有不同提示",()=>{
  const ctx=createCanvas(scene.w,scene.h).getContext("2d");
  const labels:string[]=[];
  ctx.fillText=text=>{labels.push(text)};
  for(const final of [false,true]){
    labels.length=0;
    draw(ctx,{...scene,panes:[{layers:[{...layer,items:items.map(row=>({...row,final}))}]}]});
    expect(labels.includes("未收盘")).toBe(!final);
  }
});
test("同图跨数量级时微价不能读成零",()=>{
  expect(Number(format(1e-9,2))).toBe(1e-9);
});

test("同一时间的副图标记不能落到主图",()=>{
  const ctx=createCanvas(scene.w,scene.h).getContext("2d");
  const rows:number[]=[];
  ctx.fillText=(text,_,y)=>{if(text==="副图") rows.push(y)};
  const marks=[{at:0,text:"副图",pane:1,layer:0}];
  const layout=draw(ctx,{...scene,marks,panes:[...scene.panes,{layers:[layer]}]});
  expect(rows.map(y=>layout.paneAt(y))).toEqual([1]);
});

test("跨闰年按本地年初、月初和日界线标时间",()=>{
  const from=+new Date(2023,0,1);
  const dates=(months:number)=>times(from,+new Date(2023,months,1),700).map(r=>new Date(r.t));
  expect(dates(72).map(d=>[d.getMonth(),d.getDate()])).toEqual(Array(6).fill([0,1]));
  expect(dates(6).map(d=>d.getDate())).toEqual(Array(6).fill(1));
  const day=+new Date(2024,2,8);
  expect(times(day,+new Date(2024,2,14),700).map(r=>new Date(r.t).getHours())).toEqual(Array(6).fill(0));
});

test("窄屏对比保留两条线的名字",()=>{
  const ctx=createCanvas(560,840).getContext("2d"),labels:string[]=[];
  ctx.fillText=t=>{labels.push(t)};
  const layers=["MA 10","MA 20"].map(name=>({...layer,name,as:"line" as const,
    items:items.map(x=>({...x,v:{value:48234.5}}))}));
  draw(ctx,{...scene,w:560,h:840,ratio:2,panes:[{layers}]});
  expect(labels).toContain("MA 10");
  expect(labels).toContain("MA 20");
});

test("图例放不下时先省日期和带的数值，每一层的名字都在",()=>{
  const band=(at:number)=>({at,known:at,v:{upper:48900.1,mid:48234.5,lower:47600.2}});
  const layers=[layer,{...layer,name:"MA 10",as:"line" as const,items:items.map(x=>({...x,v:{value:48234.5}}))},
    {...layer,name:"BOLL 20",as:"band" as const,items:items.map(x=>band(x.at))}];
  for(const w of [360,520,820,1400]){
    const ctx=createCanvas(w*2,960).getContext("2d"),labels:string[]=[];
    ctx.fillText=t=>{labels.push(t)};
    draw(ctx,{...scene,w:w*2,h:960,ratio:2,panes:[{layers}]});
    expect(labels).toContain("MA 10");
    expect(labels).toContain("BOLL 20");
    expect(labels.includes("收")).toBe(w>360);
    expect(labels.includes("48,900.1")).toBe(w===1400);
    expect(labels.includes("开")).toBe(w>=820);
  }
});
