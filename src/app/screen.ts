import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { track, caption, dark, light, draw, book, table, type Layer, type Scene } from "../draw";
import { units, fieldUnits } from "../kinds";
import { feedKey, type Manifest } from "../base";
import type { Menu } from "../menu";
import type { Term } from "../term";
import type { Series } from "./series";
import type { View } from "./view";

export function geometry(term:Term) {
  const {w,h,cell}=term.size();
  return {w,h,ratio:Math.max(1,Math.round(cell.h/18))};
}

export function status(all:Series[],message:string,label:(s:Series)=>string): Scene["state"] {
  if (message) return {tone:"stale",text:message};
  const stopped=all.find(s=>["down","off","error"].includes(s.state.is));
  if (stopped) {
    const name=Array.from(label(stopped)).slice(0,8).join("");
    const {is,why,last}=stopped.state;
    if (is==="off" || /请先启用模块|上游已停止/.test(why??""))
      return {tone:"stale",text:name+"已停，请到“已有行情”启用"};
    if (is==="error") return {tone:"stale",text:name+"数据有误，请让 AI 检查模块"};
    const t=stopped.items.at(-1)?.known ?? last;
    return {tone:"stale",text:name+"断开，正在重连"+(t==null?"":"，停在 "+new Date(t).toTimeString().slice(0,5))};
  }
  if (all.some(s=>s.state.is==="filling")) return {tone:"filling",text:"补收中"};
  return {tone:"live",text:all.every(s=>!s.out.live && !s.feed.from)?"历史":"实时"};
}

export function screen(term:Term,view:View,modules:ReadonlyMap<string,Manifest>,red=false) {
  const palette=(t:Scene["theme"])=>red?{...t,up:t.down,down:t.up}:t;
  const night=palette(dark),day=palette(light);
  let canvas:Canvas|undefined, tracker:ReturnType<typeof track>|undefined;
  let pixels:Buffer|undefined, height=0, signature="";
  let last:Menu|undefined, lastTheme:Scene["theme"]|undefined, frame={};
  return async (menu:Menu, data:Map<string,Series>, message:string, hint="") => {
    const {w,h,ratio}=geometry(term);
    const theme=term.look().dark ? night : day;
    const all=[...data.values()];
    const resolve=(s:Series)=>units(s.feed,name=>modules.get(name));
    const state=status(all,message,s=>{
      if (menu.block==="book") return "盘口";
      if (menu.block==="chart") {
        const layer=menu.panes.flatMap(p=>p.layers).find(l=>data.get(feedKey(l.feed))===s);
        if (layer?.as==="volume") return "成交量";
        if (layer?.as==="candles") return s.out.title ?? "K 线";
      }
      return caption(s.feed,s.out,modules.get(s.feed.module));
    });
    if (hint && !message) state.text=hint;
    if (!canvas || canvas.width!==w || height!==h) {
      if (pixels?.buffer instanceof ArrayBuffer) pixels.buffer.transfer(0);
      pixels=undefined;
      if (canvas) canvas.width=1;
      height=h;
      canvas=createCanvas(w,Math.min(160,h)+8);
      last=undefined;
    }
    if (last!==menu || lastTheme!==theme) {
      last=menu;
      lastTheme=theme;
      frame={};
      tracker=undefined;
    }
    const {cols,rows}=term.size();
    pixels??=Buffer.allocUnsafe(w*h*4);
    const key=menu.block==="chart"
      ? JSON.stringify([ratio,state,view.range,all.map(s=>s.visible(view.range).covers)])
      : String(ratio);
    if (key!==signature) tracker=undefined;
    signature=key;
    const active=tracker??track(canvas,ratio);
    // 画图或发送中断后不能拿未完成的指令作为下一帧基准。
    tracker=undefined;
    const ctx=active.pen;
    async function present(){
      const changes=active.render(pixels!,w,h);
      await term.picture(pixels!,w,h,{row:1,col:1,cols,rows,frame,changes});
      tracker=active;
    }
    const tiny=w/ratio<250 || h/ratio<(menu.block==="chart"?75+66*menu.panes.length:menu.block==="book"?166:140);
    view.layout=undefined;
    if (tiny) {
      ctx.fillStyle=theme.paper;
      ctx.fillRect(0,0,w/ratio,h/ratio);
      ctx.fillStyle=theme.ink;
      ctx.font='14px Arial, "PingFang SC", sans-serif';
      ctx.textAlign="left";
      ctx.fillText(state.tone==="stale" || hint?state.text:"请拉大窗口查看 "+menu.title,8,Math.min(h/ratio,24),Math.max(1,w/ratio-16));
      return present();
    }
    if (menu.block!=="chart") {
      const s=all[0]!;
      const u=resolve(s);
      const paint=menu.block==="book"?book:table;
      view.rows=paint(ctx,{w,h,ratio,theme,title:menu.title,state,items:s.items,
        units:menu.block==="book"?{price:u.quote,amount:u.unit}:fieldUnits(s.type,u,true),
        fields:Object.keys(s.type.fields),offset:view.rows.offset});
      return present();
    }
    const marks:Scene["marks"]=[];
    const marked=new Set<Series>();
    const panes=menu.panes.map((p,pane)=>({layers:p.layers.map(({as,feed},layer):Layer=>{
      const series=data.get(feedKey(feed))!;
      if (series.marks.length && !marked.has(series)) {
        for (const m of series.marks) marks.push({...m,pane,layer});
        marked.add(series);
      }
      const {out}=series;
      const period=series.period ?? undefined;
      const {items,covers}=series.visible(view.range);
      const key=as as Layer["as"];
      const u=resolve(series);
      if (key==="volume") return {as:key,period,name:"成交量",unit:"",units:{amount:u.coin,price:u.quote},items,covers};
      const name=caption(feed,out,modules.get(feed.module));
      const unit=out.kind==="funding@1"?"%":key==="dots"?u.quote:u.unit;
      return {as:key,period,name,unit,items,covers};
    })}));
    view.layout=draw(ctx,{w,h,ratio,title:menu.title,theme,state,panes,view:view.range,
      cursor:view.cursor,pick:view.pick,marks});
    await present();
  };
}
