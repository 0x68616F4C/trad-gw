import {expect,test} from "bun:test";
import type { Manifest } from "../base/types";
import { caption, units } from "./caption";
import { layers } from "./index";

test("指标用模块说明和数据参数命名，费率按百分比画柱",()=>{
  const ma:Manifest={name:"ma",title:"简单移动平均",about:"",gives:{
    ma:{kind:"value@1",params:{length:{type:"number",default:20}}}
  }};
  const f={module:"ma",output:"ma",params:{length:7}};
  expect(caption(f,ma.gives.ma!,ma)).toBe("MA 7");
  expect(caption({...f,params:{}},ma.gives.ma!,ma)).toBe("MA 20");
  const boll:Manifest={name:"boll",title:"布林带",about:"",gives:{boll:{kind:"band@1",params:{}}}};
  expect(caption({module:"boll",output:"boll",params:{}},boll.gives.boll!,boll)).toBe("BOLL 20, 2");
  expect(caption({...f,output:"signal"},ma.gives.ma!,{...ma,title:"波动率"})).toBe("波动率");
  expect(caption(f,{kind:"funding@1",params:{}})).toBe("资金费率");
  const bar=layers.bars.point({at:1,known:1,v:{rate:-0.0001,hours:8}});
  expect(bar.value).toBe(-0.01);
  expect(units({...f,params:{symbol:"BTC-USDT-SWAP"}},{kind:"candle@1",unit:"USDT",params:{}}))
    .toEqual({amount:"BTC",price:"USDT"});
});
