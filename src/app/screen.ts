import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { dark, light, draw, layers, type Context, type Layer, type Scene } from "../draw";
import { feedKey } from "../base";
import type { Menu } from "../menu";
import type { Term } from "../term";
import type { Series } from "./series";
import type { View } from "./view";

export function geometry(term:Term) {
  const {w,h,cell}=term.size();
  return {w,h,ratio:Math.max(1,Math.round(cell.h/18)),scale:1};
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

type Box = {x:number;y:number;w:number;h:number};
type Paint = Box & {ink:string;alpha:number;run:()=>void;solid:boolean};

// 只保留一份完整的 RGBA。用同一条画布重放涉及变化区域的指令。
function track(canvas:Canvas,ratio:number) {
  const ctx=canvas.getContext("2d");
  let prior:Paint[]=[], current:Paint[]=[];
  let path:(()=>void)[]=[], shape="", left=0,top=0,right=0,bottom=0;
  let dash:number[]=[];
  const stack:{ink:unknown;alpha:number;clip:boolean}[]=[];
  const point=(x:number,y:number)=>{
    left=Math.min(left,x); top=Math.min(top,y);
    right=Math.max(right,x); bottom=Math.max(bottom,y);
  };
  const widths=new Map<string,number>();
  function measure(text:string) {
    const k=pen.font+text;
    let width=widths.get(k);
    if(width===undefined) {
      ctx.font=pen.font;
      width=ctx.measureText(text).width;
      if(widths.size>=512)widths.clear();
      widths.set(k,width);
    }
    return {width};
  }
  function record(x:number,y:number,w:number,h:number,ink:string,run:()=>void,solid=false) {
    current.push({x,y,w,h,ink,alpha:pen.globalAlpha,run,solid});
  }
  function line(fill:boolean) {
    const steps=path,color=String(fill?pen.fillStyle:pen.strokeStyle),pattern=dash,width=pen.lineWidth;
    if(left===Infinity)return;
    record(left,top,right-left,bottom-top,shape+color+width+pattern+fill,()=>{
      ctx.beginPath();
      for(const step of steps)step();
      if(fill){ctx.fillStyle=color;ctx.fill();}
      else {ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(pattern);ctx.stroke();ctx.setLineDash([]);}
    });
  }
  const pen:Context={
    fillStyle:"",strokeStyle:"",font:"",textAlign:"left",textBaseline:"middle",
    lineWidth:1,lineJoin:"round",globalAlpha:1,measureText:measure,
    // 重放时统一按终端倍率变换，记录保留逻辑坐标。
    scale(){},
    save(){stack.push({ink:this.fillStyle,alpha:this.globalAlpha,clip:false});},
    restore(){
      const s=stack.pop()!;
      this.fillStyle=s.ink;
      this.globalAlpha=s.alpha;
      if(s.clip)record(0,0,Infinity,Infinity,"restore",()=>ctx.restore());
    },
    fillRect(x,y,w,h) {
      const ink=String(this.fillStyle);
      record(Math.min(x,x+w),Math.min(y,y+h),Math.abs(w),Math.abs(h),ink,()=>{ctx.fillStyle=ink;ctx.fillRect(x,y,w,h);},true);
    },
    fillText(text,x,y,max) {
      const {font,textAlign:align}=this,ink=String(this.fillStyle);
      const width=Math.min(max??Infinity,measure(text).width);
      const l=x-(align==="center"?width/2:align==="right"?width:0);
      record(l-6,y-16,width+12,32,ink+font+align+text,()=>{
        ctx.fillStyle=ink;ctx.font=font;ctx.textAlign=align as typeof ctx.textAlign;
        ctx.fillText(text,x,y,max);
      });
    },
    setLineDash(d){dash=d;},
    beginPath() { left=top=Infinity;right=bottom=-Infinity;path=[];shape=""; },
    moveTo(x,y) {point(x,y);shape+="M"+x+","+y;path.push(()=>ctx.moveTo(x,y));},
    lineTo(x,y) {point(x,y);shape+="L"+x+","+y;path.push(()=>ctx.lineTo(x,y));},
    arc(x,y,r,a,b){point(x-r,y-r);point(x+r,y+r);shape+=[x,y,r,a,b];path.push(()=>ctx.arc(x,y,r,a,b));},
    rect(x,y,w,h){point(x,y);point(x+w,y+h);shape+=[x,y,w,h];path.push(()=>ctx.rect(x,y,w,h));},
    clip(){
      stack.at(-1)!.clip=true;
      const steps=path;
      record(0,0,Infinity,Infinity,shape,()=>{ctx.save();ctx.beginPath();for(const step of steps)step();ctx.clip();});
    },
    fill(){line(true);},
    stroke(){line(false);},
  };
  function render(pixels:Buffer,w:number,h:number) {
    const areas=changed(w,h);
    const list=areas.length>16?[{x:0,y:0,w,h}]:areas;
    const step=canvas.height-8;
    for(const r of list) {
      // 固定条带原点，让斜线在局部更新和整帧重画时使用同一裁剪边界。
      for(let top=r.y-r.y%step;top<r.y+r.h;top+=step) {
        const y=Math.max(r.y,top);
        const lines=Math.min(top+step,r.y+r.h)-y;
        ctx.save();
        // 纵向留出抗锯齿边缘，横向保留原点，避免虚线取整偏移。
        ctx.translate(0,4-top);
        ctx.scale(ratio,ratio);
        ctx.textBaseline="middle";ctx.lineJoin="round";
        let alpha=1;
        for(const p of prior) {
          if(p.x*ratio>r.x+r.w+2 || p.y*ratio>y+lines+2 ||
            (p.x+p.w)*ratio<r.x-2 || (p.y+p.h)*ratio<y-2) continue;
          if(alpha!==p.alpha) ctx.globalAlpha=alpha=p.alpha;
          if(p===prior[0] && p.solid){
            ctx.fillStyle=p.ink;
            ctx.fillRect(r.x/ratio,y/ratio,r.w/ratio,lines/ratio);
            continue;
          }
          p.run();
        }
        ctx.restore();
        const bytes=ctx.getImageData(r.x,4+y-top,r.w,lines).data;
        const buf=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
        if (r.w===w) pixels.set(buf,y*w*4);
        else for(let i=0;i<lines;i++) buf.copy(pixels,((y+i)*w+r.x)*4,i*r.w*4,(i+1)*r.w*4);
        if (bytes.buffer instanceof ArrayBuffer) bytes.buffer.transfer(0);
      }
    }
    return list;
  }
  function changed(w:number,h:number) {
    const areas:Box[]=[];
    function include(p:Box) {
      const x=Math.max(0,Math.floor(p.x*ratio)-2),y=Math.max(0,Math.floor(p.y*ratio)-2);
      const end=Math.min(w,Math.ceil((p.x+p.w)*ratio)+2),base=Math.min(h,Math.ceil((p.y+p.h)*ratio)+2);
      if(end<=x || base<=y)return;
      const next={x,y,w:end-x,h:base-y};
      for(const a of areas) {
        const u=Math.min(a.x,x),v=Math.min(a.y,y);
        const dx=Math.max(a.x+a.w,end)-u,dy=Math.max(a.y+a.h,base)-v;
        if(dy<=Math.max(160,a.h,next.h) && dx*dy<=a.w*a.h+next.w*next.h+6400) {
          a.x=u;a.y=v;a.w=dx;a.h=dy;
          return;
        }
      }
      areas.push(next);
    }
    const same=(p:Paint,q:Paint)=>p.x===q.x && p.y===q.y && p.w===q.w && p.h===q.h && p.solid===q.solid && p.ink===q.ink && p.alpha===q.alpha;
    if(prior.length) {
      let i=0,j=0;
      while((i<prior.length || j<current.length) && areas.length<=16) {
        const p=prior[i],q=current[j];
        if(p && q && same(p,q)) {i++;j++;continue;}
        if(p && q && prior[i+1] && same(prior[i+1]!,q)) {include(p);i++;continue;}
        if(p && q && current[j+1] && same(p,current[j+1]!)) {include(q);j++;continue;}
        // 柱子只有一端移动时，另一端和中间的像素不变。
        if(p?.solid && q?.solid && p.x===q.x && p.w===q.w && p.ink===q.ink && p.alpha===q.alpha &&
            (p.y===q.y || p.y+p.h===q.y+q.h)) {
          const y=p.y===q.y?p.y+Math.min(p.h,q.h):Math.min(p.y,q.y);
          include({x:p.x,y,w:p.w,h:Math.abs(p.h-q.h)});
          i++;j++;continue;
        }
        if(p) {include(p);i++;}
        if(q) {include(q);j++;}
      }
    } else areas.push({x:0,y:0,w,h});
    prior=current;
    current=[];
    return areas;
  }
  return {pen,render};
}

export function screen(term:Term,view:View) {
  let canvas:Canvas|undefined, tracker:ReturnType<typeof track>|undefined;
  let pixels:Buffer|undefined, height=0, signature="";
  let last:Menu|undefined, lastTheme:Scene["theme"]|undefined, frame={};
  return async (menu:Menu, data:Map<string,Series>, message:string) => {
    const {w,h,ratio}=geometry(term);
    const theme=term.look().dark ? dark : light;
    const all=[...data.values()];
    const state=status(all,message);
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
    const key=JSON.stringify([ratio,state,view.range,all.map(s=>s.visible(view.range).covers)]);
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
    const tiny=w/ratio<250 || h/ratio<75+75*(menu.block==="chart"?menu.panes.length:1);
    if (tiny || menu.block!=="chart") {
      const width=w/ratio,height=h/ratio;
      view.layout=undefined;
      ctx.fillStyle=theme.paper;
      ctx.fillRect(0,0,width,height);
      ctx.fillStyle=theme.ink;
      ctx.font='14px Arial, "PingFang SC", sans-serif';
      ctx.textAlign="left";
      if (tiny) {
        ctx.fillText("请拉大窗口查看 "+menu.title,8,Math.min(height,24),Math.max(1,width-16));
      } else {
        ctx.fillText(menu.title,16,26,width*0.56);
        ctx.textAlign="right";
        ctx.fillStyle=state.tone==="live"?theme.up:theme.muted;
        ctx.fillText(state.text,width-16,26,width*0.35);
        ctx.fillStyle=theme.grid;
        ctx.fillRect(0,42,width,1);
        const rows=all[0]!.items;
        const n=Math.floor((height-42)/23);
        const last=rows.at(-1);
        if (menu.block==="book" && last) {
          let y=63;
          for(const side of ["ask","bid"]) {
            const levels=(last.v[side] as number[][]).slice(0,Math.floor(n/2));
            if (side==="ask") levels.reverse();
            for (const [price,quantity] of levels) {
              ctx.fillStyle=state.tone!=="live"?theme.muted:side==="ask"?theme.down:theme.up;
              ctx.fillText(side==="ask"?"卖":"买",32,y);
              ctx.fillText(String(price),width/2,y,width/2-52);
              ctx.fillStyle=theme.ink;
              ctx.fillText(String(quantity),width-16,y,width/2-32);
              y+=23;
            }
          }
        } else {
          rows.slice(-n).reverse().forEach((x,i)=>{
            const y=63+i*23;
            ctx.fillStyle=theme.muted;
            ctx.fillText(clock(x.at),80,y);
            ctx.fillStyle=theme.ink;
            ctx.fillText(Object.entries(x.v).map(([k,v])=>k+" "+v).join("   "),width-16,y,width-112);
          });
        }
      }
      return present();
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
    await present();
  };
}
