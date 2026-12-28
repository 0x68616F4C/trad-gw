import {expect,test} from "bun:test";
import type {Manifest} from "../base/types";
import {units,fieldUnits,kind} from "./index";

const data:Manifest={name:"m",title:"成交",about:"",symbols:{"*-USD":"USD"},
  gives:{t:{kind:"trade@1",unit:"币",params:{symbol:{type:"text",default:"ABC-USD"}}}}};
const feed={module:"m",output:"t",params:{}};

test("品种默认值拆出币和计价，数量单位不能是空白",()=>{
  expect(fieldUnits(kind("trade@1")!,units(feed,()=>data))).toEqual({price:"USD",size:"ABC"});
  for(const symbol of ["-USD","  -USD","\t-USD"])
    expect(()=>units({...feed,params:{symbol}},()=>data)).toThrow("品种");
});
