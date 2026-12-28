import {expect,test} from "bun:test";
import type {Manifest} from "../base";
import {caption} from "./caption";
import {layers} from "./index";

test("图例取清单顺序、默认值和实际倍数",async()=>{
  const m:Manifest=await Bun.file(import.meta.dir+"/../../modules/boll/manifest.json").json();
  const out=m.gives.boll!;
  const f={module:m.name,output:"boll",params:{}};
  expect(caption(f,out,m)).toBe("BOLL 20, 2");
  expect(caption({...f,params:{multiplier:3,length:9}},out,m)).toBe("BOLL 9, 3");
  expect(caption(f,{...out,title:undefined},m)).toBe(m.title+" 20, 2");
});
test("费率用实际间隔",()=>{
  const item={at:1,known:1,v:{rate:-0.0001,hours:4}};
  expect(layers.bars.point(item).hours).toBe(4);
  expect(layers.bars.point(item).value).toBe(-0.01);
});
