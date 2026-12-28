import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { PassThrough } from "node:stream";
import { feedKey } from "../base";
import { dark, draw, light, layers } from "../draw";
import type { Menu } from "../menu";
import { openTerm } from "../term";
import { screen, status } from "./screen";
import { Series } from "./series";
import { View } from "./view";

test("按原像素拼回矩形，与独立整帧比较涨跌、价签、选区、明暗、菜单和尺寸",async()=>{
  const term=await openTerm({input:new PassThrough(),output:new PassThrough(),env:{SSH_TTY:"1"}});
  try {
    const feed={module:"fake",output:"candles",params:{period:"1m"}};
    const s=new Series(feed,{kind:"candle@1",params:{},live:"socket",unit:"元"},1);
    const data=new Map([[feedKey(feed),s]]);
    const kinds=["candles","volume"] as const;
    let menu:Menu={block:"chart",title:"行情",panes:kinds.map(as=>({layers:[{as,feed}]}))};
    const view=new View();
    const modules=new Map([[feed.module,{name:feed.module,title:layers.candles.name,about:"",gives:{candles:s.out}}]]);
    let paint=screen(term,view,modules);
    view.reset(60000,false,820,60000*86-1);
    const {from,to}=view.range;
    for(let at=from;at<to;at+=60000)
      s.items.push({at,known:at+60000,v:{open:90,high:115,low:75,close:90+Math.sin(at)*10,volume:10}});
    s.covers=[[from,to]];
    s.state={is:"live",last:to};
    let theme=dark,w=1640,h=1050;
    term.look=()=>({dark:theme===dark,bg:theme.paper,fg:theme.ink});
    term.size=()=>({w,h,cell:{w:10,h:35},cols:w/10,rows:h/35});
    const canvas=createCanvas(w,h);
    let copy=Buffer.alloc(w*h*4),frame:object|undefined;
    let reset=true,partial=false;
    term.picture=async(bytes,width,height,area)=>{
      expect([width,height]).toEqual([w,h]);
      if(reset){
        expect(area!.frame).not.toBe(frame);
        expect(area!.changes).toEqual([{x:0,y:0,w,h}]);
      }
      frame=area!.frame;
      for(const r of area!.changes!) {
        if(r.w*r.h<w*h)partial=true;
        for(let j=r.y;j<r.y+r.h;j++) {
          const offset=(j*w+r.x)*4;
          copy.set(bytes.subarray(offset,offset+r.w*4),offset);
        }
      }
      reset=false;
    };
    for(let i=0;i<14;i++){
      if(i===7){theme=light;reset=true;}
      if(i===8){menu={...menu,title:"均线示例"};reset=true;}
      if(i===9){w=1200;h=840;canvas.width=w;canvas.height=h;copy=Buffer.alloc(w*h*4);reset=true;}
      if(i===10)view.cursor={x:386,y:347};
      if(i===11)view.pick=[from+120000,from+360000];
      if(i===12)view.cursor=undefined;
      if(i===13){
        paint=screen(term,view,modules,true);
        theme={...light,up:light.down,down:light.up};
        reset=true;
      }
      const v=s.items.at(-1)!.v;
      v.close=90+Math.sin(i)*12;
      v.volume=i%9;
      const hint=i===8?"图已改，按 U 退回":"";
      await paint(menu,data,"",hint);
      draw(canvas.getContext("2d"),{
        w,h,ratio:2,theme,title:menu.title,view:view.range,marks:[],cursor:view.cursor,pick:view.pick,
        state:{tone:"live",text:hint || "实时"},
        panes:kinds.map(as=>({layers:[{as,name:as==="volume"?"成交量":layers[as].name,unit:as==="volume"?"":"元",items:s.items,covers:s.covers}]}))
      });
      expect(copy.equals(canvas.data()),"第 "+i+" 帧").toBe(true);
    }
    expect(partial).toBe(true);

    // 斜线跨越条带，移动价线经过缺口时也应与重新画整图一致。
    s.covers=[[from,from+800000],[from+2500000,to]];
    for (const close of [96,87,101]) {
      s.items.at(-1)!.v.close=close;
      await paint(menu,data,"");
      const fresh=screen({...term,picture:async bytes=>{
        expect(copy.equals(bytes)).toBe(true);
      }},view,modules,true);
      await fresh(menu,data,"");
    }
  } finally {term.close();}
});

test("同一时间副图标记的引线只出现在自己的格子里",async()=>{
  const input=new PassThrough(),output=new PassThrough();
  const ready=openTerm({input,output,env:{SSH_TTY:"1"}});
  input.write("\x1b[4;600;800t\x1b[?62c");
  const term=await ready;
  try {
    const out={kind:"candle@1",unit:"元",params:{}};
    const feeds=["a","b"].map(output=>({module:"m",output,params:{period:"1m"}}));
    const modules=new Map([["m",{name:"m",title:"价格",about:"",gives:{a:out,b:out}}]]);
    const view=new View();
    view.reset(60000,false,800,6000000);
    const data=new Map<string,Series>();
    for(const [i,feed] of feeds.entries()){
      const s=new Series(feed,out,i+1);
      s.add([{at:3600000,known:3660000,v:{open:10,high:15,low:5,close:11,volume:1}}]);
      if(i) s.marks=[{at:3600000,text:"副图"}];
      data.set(feedKey(feed),s);
    }
    const panes=new Set<number|null>();
    term.picture=async(bytes,w)=>{
      for(let i=0;i<bytes.length;i+=4)
        if(bytes[i]===101 && bytes[i+1]===159 && bytes[i+2]===255)
          panes.add(view.layout!.paneAt(Math.floor(i/4/w)));
    };
    await screen(term,view,modules)({block:"chart",title:"测试",
      panes:feeds.map(feed=>({layers:[{as:"candles",feed}]}))},data,"");
    expect([...panes]).toEqual([1]);
  } finally {term.close()}
});

test("状态点明出错层，恢复后清掉提示",()=>{
  const s=new Series({module:"demo",output:"v",params:{}},{kind:"value@1",params:{},live:"socket"},1);
  s.state={is:"error",last:null};
  expect(status([s],"",()=>"成交量").text).toBe("成交量数据有误，请让 AI 检查模块");
  s.state={is:"off",last:null};
  expect(status([s],"",()=>"均线").text).toBe("均线已停，请到“已有行情”启用");
  s.state={is:"down",last:new Date(2026,1,1,14,32).getTime()};
  expect(status([s],"",()=>"盘口").text).toBe("盘口断开，正在重连，停在 14:32");
  s.state={is:"live",last:null};
  expect(status([s],"",()=>"盘口").text).toBe("实时");
});
