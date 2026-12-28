import { expect, test } from "bun:test";
import { View } from "./view";

function setup() {
  const view=new View();
  view.reset(60000,false,930,1800000000000);
  view.layout={plot:{x:10,y:20,w:500,h:300},timeAt:x=>x,xOf:t=>t,paneAt:()=>0};
  return view;
}

test("滚轮连发沿鼠标缩放，横移后新行情不改变所看的时间",()=>{
  const view=setup();
  const time=()=>view.range.from*0.6+view.range.to*0.4;
  const anchor=time();
  view.mouse({kind:"wheel",button:1,dy:1,x:210,y:50});
  expect(time()).toBeCloseTo(anchor,1);
  for(let i=0;i<300;i++) view.mouse({kind:"wheel",button:0,dy:-1,x:210,y:50});
  expect(time()).toBeCloseTo(anchor,1);
  expect(view.range.to-view.range.from).toBe(6*60000);
  view.mouse({kind:"wheel",button:2,dx:-1,x:110,y:50});
  const before=view.range;
  view.advance(1800000060000);
  expect(view.range).toEqual(before);
  for(let i=0;i<500;i++) view.mouse({kind:"wheel",button:1,dy:1,x:210,y:50});
  expect(view.range.to-view.range.from).toBe(3000*60000);
});
test("空格拖动和反向框选，最右边界不产生空区间",()=>{
  const view=setup();
  const start=view.range.from;
  const drag=(x:number,end:number)=>{
    view.mouse({kind:"down",button:0,x,y:100});
    view.mouse({kind:"move",button:0,x:end,y:100});
    view.mouse({kind:"up",button:0,x:end,y:100});
  };
  view.space=true;
  drag(40,140);
  expect(view.range.from).toBe(start-1200000);
  expect(view.pick).toBeUndefined();
  drag(270,60);
  expect(view.pick).toEqual([start-600000,start+1980000]);
  view.cancel();
  expect(view.pick).toBeUndefined();
});
