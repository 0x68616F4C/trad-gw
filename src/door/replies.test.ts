import {expect,test} from "bun:test";
import {push, reply} from "./replies";

test("客人拒绝截断的行情、错误选区和伪造的界面指令",()=>{
  for (const msg of [
    {do:"seen",here:true},
    {do:"seen",here:true,visible:"false"},
    {do:"now",sub:1,items:[{at:0}]},
    {do:"past",sub:1,items:[],covers:[[2,1]]},
    {do:"state",sub:1,state:{is:"live",last:"0"}},
    {do:"state",sub:1,state:{is:"live",last:null,since:"0"}},
    {do:"state",sub:1,state:{is:"down",last:null,covers:[[1,1]]}},
    {do:"menu",menu:{block:"chart",title:"图",panes:[]}},
    {do:"open",id:1,argv:[3],label:"图"},
  ]) expect(()=>push(msg)).toThrow();
  expect(()=>reply("find",{modules:[],feeds:[],blocks:[],pick:{}})).toThrow();
  expect(()=>reply("query",{items:[],covers:[],state:null})).toThrow();
  expect(()=>reply("show",{block:7})).toThrow();
});

test("show 必须说明块是否在窗口里", () => {
  expect(() => reply("show", { block: "1", where: "w" })).toThrow();
});
