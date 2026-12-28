import { expect, test } from "bun:test";
import { Series } from "./series";
import type {Item} from "../base";

const make = () => new Series({module:"m", output:"v",params:{period:"1m"}}, {kind:"value@1",params:{}}, 1);
const row = (at:number,value=1,known=at):Item => ({at,known,v:{value},final:false});

test("重复不重画，旧推送不能倒退，收盘后不重新开，历史乱序和缺口",()=>{
  const s=make();
  expect(s.add([row(120000),row(0)],[[120000,180000],[0,60000]])).toBe(true);
  expect(s.add([row(0)])).toBe(false);
  expect(s.add([row(0,2,10)])).toBe(true);
  expect(s.add([row(0,3,5)])).toBe(false);
  expect(s.items.map(x=>x.v.value)).toEqual([2,1]);
  expect(s.covers).toEqual([[0,60000],[120000,180000]]);
  s.add([{...row(0,4,60000),final:true},row(60000)]);
  expect(s.add([row(0,1,61000)])).toBe(false);
  expect(s.covers).toEqual([[0,180000]]);
});
test("拒绝空值和半截范围，保留旧数据",()=>{
  const s=make();
  s.add([row(0)]);
  expect(()=>s.add([{...row(0),v:{value:null}}])).toThrow();
  expect(()=>s.add([],[[2,1]])).toThrow();
  expect(s.items).toEqual([row(0)]);
});

test("跨过一万根后只取当前窗口，继续往左时替换旧页",async()=>{
  const s=make();
  const calls:[number,number][]=[];
  const end=30000*60000;
  s.from=end-120*60000;
  s.add([row(end)]);
  const query=async(from:number,to:number)=>{
    calls.push([from,to]);
    return {items:[row(from)],covers:[[from,to] as [number,number]],next:null};
  };
  for(const start of [16000,8000,4000]) {
    const view={from:start*60000,to:(start+120)*60000};
    await s.history(view,query);
    expect(s.visible(view).items.length).toBe(1);
    expect(s.history(view,query)).toBeUndefined();
  }
  expect(calls.length).toBe(3);
  expect(calls.every(([a,b])=>b-a<=200*60000)).toBe(true);
  expect(s.visible({from:s.from,to:end+1}).items).toEqual([row(end)]);
});

test("只画计算层时，视野沿用输入的小时周期",()=>{
  const from={bars:{module:"m",output:"bars",params:{period:"1h"}}};
  const s=new Series({module:"calc",output:"line",params:{},from},{kind:"value@1",params:{}},1);
  expect(s.period).toBe(3600000);
  s.add([row(0)]);
  expect(s.covers).toEqual([[0,3600000]]);
});

test("同价收盘也要更新，已收盘的修订按写入顺序",()=>{
  const s=make();
  s.add([row(0)]);
  expect(s.add([{...row(0,1,60000),final:true}])).toBe(true);
  s.add([{...row(0,3,70000),final:true}]);
  s.add([{...row(0,2,61000),final:true}]);
  expect(s.items[0]?.v.value).toBe(2);
});
