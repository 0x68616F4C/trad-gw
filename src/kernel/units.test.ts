import {expect,test} from "bun:test";
import type {Manifest,Feed} from "../base";
import {units,fieldUnits,kind} from "../kinds";
import {validate,compatible} from "./permit";

const symbols={"*USDT":"USDT","*BTC":"BTC"};
const src:Manifest={name:"source",title:"行情",about:"",symbols,goes:{http:[],socket:[]},
  gives:{p:{kind:"price@1",params:{symbol:"text"},try:{symbol:"ETHBTC"}}}};
const feed={module:"source",output:"p",params:{symbol:"ETHBTC"}};
const check=(m:Manifest)=>validate(m.name,m,new Set());
test("取数要写规则，试用和每个固定选项都要匹配",()=>{
  check(src);
  const bad:Manifest["symbols"][]=[undefined,{},{"**":"元"},{"*":" "}];
  for(const rules of bad)
    expect(()=>check({...src,symbols:rules})).toThrow("symbols");
  expect(()=>check({...src,gives:{p:{...src.gives.p!,params:{symbol:["ETHBTC","XEUR"]}}}})).toThrow(/XEUR.*symbols/);
  expect(()=>check({...src,gives:{p:{...src.gives.p!,kind:"trade@1"}}})).toThrow("unit");
});
test("按顺序拆，价格和数量分开",()=>{
  const trade={...src,gives:{p:{...src.gives.p!,kind:"trade@1",unit:"币"}}};
  const u=units(feed,()=>trade);
  expect(u).toEqual({coin:"ETH",quote:"BTC",unit:"ETH"});
  expect(fieldUnits(kind("trade@1")!,u)).toMatchObject({price:"BTC",size:"ETH"});
  expect(units(feed,()=>({...src,symbols:{"*":"元",...symbols}}))).toEqual({coin:"ETHBTC",quote:"元",unit:"元"});
  expect(()=>units({...feed,params:{symbol:"XEUR"}},()=>src)).toThrow(/XEUR.*symbols/);
});
test("嵌套继承，不同单位要写清",()=>{
  const calc:Manifest={name:"a",title:"均值",about:"",needs:{x:{kind:"price@1"}},gives:{p:{kind:"value@1",params:{},try:{}}}};
  check(calc);
  const one={module:"a",output:"p",params:{},from:{x:feed}};
  const two:Feed={...one,module:"b",from:{x:one}};
  const b={...calc,name:"b",needs:{x:{kind:"value@1"}}};
  const get=(name:string)=>name==="source"?src:name==="a"?calc:b;
  expect(units(two,get).unit).toBe("BTC");
  Object.assign(two.from!,{y:{...feed,params:{symbol:"BTCUSDT"}}});
  Object.assign(b.needs,{y:{kind:"price@1"}});
  expect(()=>units(two,get)).toThrow("unit");
  b.gives={p:{...calc.gives.p!,unit:"% / 年"}};
  expect(units(two,get).unit).toBe("% / 年");
});
test("历史单位按实际规则比较，非试用品种也受保护",()=>{
  const change=(rules:Record<string,string>)=>compatible([src],src,{...src,symbols:rules},[]);
  change({...symbols,"*USD":"USD"});
  expect(()=>change({...symbols,"*USDT":"元"})).toThrow("单位");
  expect(()=>change({"*":"元",...symbols})).toThrow("单位");
});

test("同一计价从明确填写改成默认值，不改变历史或订阅单位",()=>{
  const m={...src,symbols:{"*BTC":"BTC"}};
  const old={...m,gives:{p:{...src.gives.p!,unit:"BTC"}}};
  compatible([old],old,m,[{feed}]);
});
test("数量字段有品种也要说明拆法，不能漏掉流量",()=>{
  const m={...src,symbols:undefined,gives:{p:{...src.gives.p!,kind:"flow@1",unit:"张"}}};
  expect(()=>check(m)).toThrow("symbols");
});

test("计算在用时按输入解析，改写相同单位可以换版",()=>{
  const old:Manifest={name:"a",title:"均值",about:"",needs:{x:{kind:"price@1"}},gives:{p:{kind:"value@1",params:{},try:{}}}};
  const slot={feed:{module:"a",output:"p",params:{},from:{x:feed}}};
  const change=(unit:string)=>compatible([],old,{...old,gives:{p:{...old.gives.p!,unit}}},[slot],()=>src);
  change("BTC");
  expect(()=>change("元")).toThrow("单位");
});
