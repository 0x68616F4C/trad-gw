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

test("无周期只在实时延长末段，断开保留真实末尾",()=>{
  const s=new Series({module:"m",output:"v",params:{}},{kind:"funding@1",params:{}},1);
  s.add([],[[0,10],[20,30]]);
  const view={from:0,to:60};
  s.state={is:"live",last:25};
  expect(s.visible(view).covers).toEqual([[0,10],[20,60]]);
  s.state={is:"down",last:25};
  expect(s.visible(view).covers).toEqual([[0,10],[20,30]]);
});

test("重连后从接通起投影，核对过的短段不切断收听，抽样停信立即收回",()=>{
  const s=new Series({module:"m",output:"v",params:{}},{kind:"funding@1",params:{}},1);
  const view={from:0,to:100};
  s.state={is:"live",last:null,covers:[[0,10]],since:30};
  expect(s.visible(view).covers).toEqual([[0,10],[30,100]]);
  s.add([],[[40,50],[60,70]]);
  expect(s.visible(view).covers).toEqual([[0,10],[30,100]]);
  s.state={is:"live",last:null,covers:[[0,10],[40,50]],since:null};
  expect(s.visible(view).covers).toEqual([[0,10],[40,50]]);
});

test("发现漏报后，新到的事件照样画得出来，中间仍算没收过",()=>{
  const s=new Series({module:"m",output:"liquidation",params:{}},{kind:"liquidation@1",params:{},live:"socket"},1);
  const v={price:1,size:1,side:"long"};
  s.add([{at:100,known:100,id:"a",v}],[[0,200]]);
  s.state={is:"live",last:100,since:null,covers:[[0,200]]};
  s.add([{at:500,known:500,id:"b",v}]);
  const {covers}=s.visible({from:0,to:1000});
  expect(covers).toEqual([[0,200],[500,501]]);
  s.state={...s.state,covers:[[0,200]]};
  expect(s.visible({from:0,to:1000}).covers).toEqual([[0,200],[500,501]]);
});

test("多个输入按名字选首个周期，换键顺序不改变周对齐",()=>{
  const bar=(period:string)=>({module:"m",output:"v",params:{period}});
  const a=bar("1w"),z=bar("1m");
  for(const from of [{z,a},{a,z}]){
    const s=new Series({module:"calc",output:"v",params:{},from},{kind:"value@1",params:{}},1);
    expect(s.period).toBe(604800000);
    expect(s.weekly).toBeTrue();
  }
});
