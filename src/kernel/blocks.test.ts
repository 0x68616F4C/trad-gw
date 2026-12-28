import {expect,test} from "bun:test";
import { kind } from "../kinds";
import { batch } from "./blocks";

test("按成交身份合并，乱序旧成交不挤走较新成交，最多留 keep 条",()=>{
  const type=kind("trade@1")!;
  const b=batch(type);
  const trade=(at:number,id:string)=>({at,id,known:at,v:{price:1}});
  b.add(Array.from({length:500},(_,i)=>trade(i,"a")));
  b.add([trade(499,"b"),trade(-1,"late"),{...trade(499,"a"),v:{price:2}}]);
  const xs=b.add([]);
  expect(xs).toHaveLength(500);
  expect(xs[0]?.at).toBe(1);
  expect(xs.slice(-2).map(r=>[r.id,r.v.price])).toEqual([["a",2],["b",1]]);
  b.clear();
  expect(b.add([])).toEqual([]);
});

test("收盘后迟到的半根不覆盖收盘，更正后的收盘可以替换",()=>{
  const b=batch(kind("candle@1")!);
  const bar=(known:number,final:boolean,close:number)=>({at:0,known,final,v:{close}});
  b.add([bar(20,false,1)]);
  expect(b.add([bar(10,false,0)])[0]?.v.close).toBe(1);
  b.add([bar(60,true,2)]);
  expect(b.add([bar(61,false,3)])[0]?.v.close).toBe(2);
  expect(b.add([bar(60,true,4)])[0]?.v.close).toBe(4);
});
