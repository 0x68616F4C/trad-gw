import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { dark, light, draw, layers, type Layer, type Scene } from "../draw";
import { feedKey } from "../base";
import type { Menu } from "../menu";
import type { Term } from "../term";
import type { Series } from "./series";
import type { View } from "./view";

export function geometry(term:Term) {
  const {w,h,cell}=term.size();
  // 终端每次压缩整帧，按面积限制传输量，鼠标仍用同一倍率映射。
  const scale=Math.min(1,Math.sqrt(216000/(w*h)),1440/w,1200/h);
  const ratio=Math.max(1,Math.round(cell.h/18)*scale);
  return {w:Math.max(1,Math.round(w*scale)),h:Math.max(1,Math.round(h*scale)),ratio,scale};
}

function clock(t:number) {
  return new Date(t).toTimeString().slice(0,8);
}

function status(all:Series[],message:string): Scene["state"] {
  const stopped=all.find(s=>["down","off","error"].includes(s.state.is));
  if (stopped || message) {
    const t=(stopped??all[0])?.items.at(-1)?.known ?? stopped?.state.last;
    const is=stopped?.state.is;
    const reason=message || (is==="error"?"数据出错":is==="off"?"已停止":"行情断开");
    return {tone:"stale",text:reason+(t==null?"":" · "+clock(t))};
  }
  if (all.some(s=>s.state.is==="filling")) return {tone:"filling",text:"补收中"};
  return {tone:"live",text:all.every(s=>!s.out.live && !s.feed.from)?"历史":"实时"};
}

export function screen(term:Term,view:View) {
  let canvas:Canvas|undefined;
  return async (menu:Menu, data:Map<string,Series>, message:string) => {
    const {w,h,ratio}=geometry(term);
    const theme=term.look().dark ? dark : light;
    const all=[...data.values()];
    const state=status(all,message);
    if (!canvas || canvas.width!==w || canvas.height!==h) canvas=createCanvas(w,h);
    const ctx=canvas.getContext("2d");
    const tiny=w/ratio<250 || h/ratio<75+75*(menu.block==="chart"?menu.panes.length:1);
    if (tiny || menu.block!=="chart") {
      view.layout=undefined;
      ctx.fillStyle=theme.paper;
      ctx.fillRect(0,0,w,h);
      ctx.fillStyle=theme.ink;
      ctx.font='14px Arial, "PingFang SC", sans-serif';
      ctx.textAlign="left";
      if (tiny) {
        ctx.fillText("请拉大窗口查看 "+menu.title,8,Math.min(h,24),Math.max(1,w-16));
      } else {
        ctx.fillText(menu.title,16,26,w*0.56);
        ctx.textAlign="right";
        ctx.fillStyle=state.tone==="live"?theme.up:theme.muted;
        ctx.fillText(state.text,w-16,26,w*0.35);
        ctx.fillStyle=theme.grid;
        ctx.fillRect(0,42,w,1);
        const rows=all[0]!.items;
        const n=Math.floor((h-42)/23);
        const last=rows.at(-1);
        if (menu.block==="book" && last) {
          let y=63;
          for(const side of ["ask","bid"]) {
            const levels=(last.v[side] as number[][]).slice(0,Math.floor(n/2));
            if (side==="ask") levels.reverse();
            for (const [price,quantity] of levels) {
              ctx.fillStyle=state.tone!=="live"?theme.muted:side==="ask"?theme.down:theme.up;
              ctx.fillText(side==="ask"?"卖":"买",32,y);
              ctx.fillText(String(price),w/2,y,w/2-52);
              ctx.fillStyle=theme.ink;
              ctx.fillText(String(quantity),w-16,y,w/2-32);
              y+=23;
            }
          }
        } else {
          rows.slice(-n).reverse().forEach((x,i)=>{
            const y=63+i*23;
            ctx.fillStyle=theme.muted;
            ctx.fillText(clock(x.at),80,y);
            ctx.fillStyle=theme.ink;
            ctx.fillText(Object.entries(x.v).map(([k,v])=>k+" "+v).join("   "),w-16,y,w-112);
          });
        }
      }
      return term.picture(canvas.data(),w,h);
    }
    const panes=menu.panes.map(p=>({layers:p.layers.map(({as,feed}):Layer=>{
      const series=data.get(feedKey(feed))!;
      const {out}=series;
      const {items,covers}=series.visible(view.range);
      const key=as as Layer["as"];
      return {as:key,name:as==="volume"?"成交量":layers[key].name,unit:as==="volume"?"":out.unit??"",items,covers};
    })}));
    view.layout=draw(ctx,{w,h,ratio,title:menu.title,theme,state,panes,view:view.range,
      cursor:view.cursor,pick:view.pick,marks:all.flatMap(s=>s.marks)});
    await term.picture(canvas.data(),w,h);
  };
}
