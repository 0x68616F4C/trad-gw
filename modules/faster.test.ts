import { expect, test } from "bun:test";
import { mkdtempDisposableSync } from "node:fs";
import { openKernel } from "../src/kernel/index";
import { openNet, type Net, type On } from "../src/net/index";
import type { Output } from "../src/base/types";

const time = 1798447799999;
const value: Output = { kind:"value@1", unit:"倍", params:{}, try:{} };

async function submit(net:Net, gives:Record<string,Output>, code:string, calc=false) {
  using dir = mkdtempDisposableSync("/tmp/faster-");
  const k = openKernel({home:dir.path, build:"test", now:()=>time, net, approve:async()=>"yes"});
  try {
    const base = { name:"probe",title:"检查",about:"测试",gives };
    const manifest = calc ? {...base, needs:{x:{kind:"value@1"}}} :
      {...base, goes:{http:["market.test/*"], socket:["market.test"]}};
    k.store.permit("probe","market.test");
    return await k.modules.submit("test",{name:"probe",manifest,code});
  } finally {
    await k.close();
  }
}

test("五分钟周期每分钟查，临近整点仍能取到上一根",async()=>{
  const net = openNet();
  let window = 0;
  net.http = async (_,ask)=>{
    window = Number(new URL(ask.url).searchParams.get("ms"));
    return {status:200,body:"[]"};
  };
  const report = await submit(net,{bars:{...value,past:false,live:{every:60000},params:{period:["5m"]},try:{period:"5m"}}},
    `return {async history({from,now},gw) {
      await gw.json("https://market.test/?ms="+(now-from));
      const at=Math.floor(now/300000)*300000-300000;
      if (at<from) throw Error("上一根不在范围内");
      return [{at,known:at+300000,v:{value:1}}];
    }}`);
  expect(window).toBe(660000);
  expect(report.live).toBeTrue();
});

test("相同输入和参数也能按产出选择计算",async()=>{
  const report = await submit(openNet(),{first:value,second:value},
    `return {calc({output,inputs}) {
      if (!["first","second"].includes(output)) throw Error("未传产出名");
      return inputs.x.map(x=>({at:x.at,v:{value:output==="first"?1:2}}));
    }}`,true);
  expect(report.live).toBeTrue();
  expect(report.checks.filter(x=>x.what.endsWith("试算"))).toHaveLength(2);
});

test("最多四样同时查，失败后继续，报告按清单排序",async()=>{
  const net = openNet();
  let active = 0, peak = 0;
  const finished:string[] = [];
  net.http = async (_,ask)=>{
    const key = new URL(ask.url).pathname.slice(1);
    peak = Math.max(peak,++active);
    await Bun.sleep(key==="a"?60:5);
    active--;
    finished.push(key);
    return {status:200,body:"{}"};
  };
  const names = ["a","b","c","d","e","f"];
  const report = await submit(net,Object.fromEntries(names.map(n=>[n,{...value,past:"recent"}])),
    `return {async history({output,now},gw){
      await gw.json("https://market.test/"+output);
      if (output==="a"||output==="e") throw Error("测试失败 "+output);
      return [{at:now,known:now,v:{value:1}}];
    }}`);
  expect(peak).toBe(4);
  expect(finished).toHaveLength(6);
  expect(finished[0]).not.toBe("a");
  expect(report.checks.filter(x=>x.what.endsWith("给得全")).map(x=>x.what[0])).toEqual(names);
  expect(report.checks.filter(x=>x.ok===false).map(x=>x.what)).toEqual(["a 给得全","e 给得全"]);
  expect(report.live).toBeFalse();
});

async function shared(messages:string[],read:string) {
  const net = openNet();
  const subs = new Set<On>();
  let timer:ReturnType<typeof setTimeout> | undefined;
  net.join = (_,say,on)=>{
    subs.add(on);
    on.up("shared",1);
    timer ??= setTimeout(()=>{
      const first = subs.values().next().value;
      for (const msg of messages) first?.text("shared",1,msg);
    },50);
    return {leave(){subs.delete(on)},again(){}};
  };
  const out:Output = {...value,past:false,live:"socket"};
  try {
    return await submit(net,{bad:out,good:out},
      `return {live({output}){return {url:"wss://market.test",join:output}},${read}}`);
  } finally { clearTimeout(timer); }
}

test("同一条连接只交一次原文，坏行报告只引用自己的消息",async()=>{
  const report = await shared(["bad","good","good","good"],
    `read(text){return [{output:text,params:{},at:Date.now(),v:{value:text==="bad"?null:1}}]}`);
  expect(report.checks.find(x=>x.what==="bad 实时通不通")?.say).toContain("原文 bad");
  expect(report.checks.find(x=>x.what==="good 实时通不通")?.ok).toBeTrue();
});

test("同一条原文给两样产出，回放不稳定只拒绝对应产出",async()=>{
  const report = await shared(["both","both","both"],
    `count:0,read(){return ["bad","good"].map(output=>({
      output,params:{},at:Date.now(),v:{value:output==="bad"?++this.count:1}
    }))}`);
  expect(report.checks.find(x=>x.what==="bad 实时通不通")?.ok).toBeFalse();
  expect(report.checks.find(x=>x.what==="good 实时通不通")?.ok).toBeTrue();
});

test("同一份结算数据经供需层分别查询年化和结算小时数",async()=>{
  using dir = mkdtempDisposableSync("/tmp/faster-");
  const kernel = openKernel({home:dir.path,build:"test",now:()=>time});
  const {modules} = kernel;
  try {
    const source = await modules.submit("test",{
      name:"rates",
      manifest:{
        name:"rates",title:"结算",about:"本地数据",goes:{http:[],socket:[]},
        gives:{funding:{kind:"funding@1",unit:"小数 / 次",params:{},try:{}}}
      },
      code:`return {history({now,from,to}){
        const at = now-10;
        return from<=at && at<to ? [{at,known:at,v:{rate:0.0001,hours:4}}] : [];
      }}`
    });
    expect(source.live).toBeTrue();
    const dirName = import.meta.dir+"/annual/";
    const annual = await modules.submit("test",{
      name:"annual",
      manifest:await Bun.file(dirName+"manifest.json").json(),
      code:await Bun.file(dirName+"module.js").text()
    });
    expect(annual.live).toBeTrue();
    const from = {funding:{module:"rates",output:"funding",params:{}}};
    for (const [output,expected] of [["annual",21.9],["hours",4]] as const) {
      const feed = {module:"annual",output,params:{},from};
      const result = await modules.hub.query("test",feed,[time-100,time]);
      expect(result.items[0]?.v.value).toBeCloseTo(expected);
    }
  } finally { await kernel.close(); }
});
