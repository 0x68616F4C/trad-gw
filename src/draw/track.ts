import type { Canvas } from "@napi-rs/canvas";
import { digitsFont } from "./list";
import type { Context } from "./types";

type Box = {x:number;y:number;w:number;h:number};
type Paint = Box & {ink:string;alpha:number;run:()=>void;solid:boolean;digits?:string};

// 只保留一份完整的 RGBA。用同一条画布重放涉及变化区域的指令。
export function track(canvas:Canvas,ratio:number) {
  const ctx=canvas.getContext("2d");
  let prior:Paint[]=[], current:Paint[]=[];
  let face="",alignment="";
  let path:(()=>void)[]=[], shape="", left=0,top=0,right=0,bottom=0;
  let dash:number[]=[];
  const stack:{ink:unknown;alpha:number;clip:boolean}[]=[];
  const point=(x:number,y:number)=>{
    left=Math.min(left,x); top=Math.min(top,y);
    right=Math.max(right,x); bottom=Math.max(bottom,y);
  };
  const widths=new Map<string,number>();
  function measure(text:string) {
    // 等宽数字只量一次，相同前缀可留在原地。
    const k=pen.font+(pen.font===digitsFont?text.length:text);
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
      if(s.clip)record(0,0,Infinity,Infinity,"restore",()=>{ctx.restore();face=alignment="";});
    },
    fillRect(x,y,w,h) {
      const ink=String(this.fillStyle);
      record(Math.min(x,x+w),Math.min(y,y+h),Math.abs(w),Math.abs(h),ink,()=>{ctx.fillStyle=ink;ctx.fillRect(x,y,w,h);},true);
    },
    fillText(text,x,y,max) {
      const {font,textAlign:align}=this,ink=String(this.fillStyle);
      const width=Math.min(max??Infinity,measure(text).width);
      const l=x-(align==="center"?width/2:align==="right"?width:0);
      const pad=font===digitsFont?9:16;
      record(l-4,y-pad,width+8,pad*2,ink+font+align+text,()=>{
        ctx.fillStyle=ink;
        if(face!==font)ctx.font=face=font;
        if(alignment!==align){ctx.textAlign=align as typeof ctx.textAlign;alignment=align;}
        ctx.fillText(text,x,y,max);
      });
      if(font===digitsFont && align==="right" && width<(max??Infinity))
        current.at(-1)!.digits=text;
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
    // 列表常有多行累计量一起变化，少传几块能省下逐块建文件和等回执的开销。
    const numeric=current.some(p=>p.digits);
    const areas=changed(w,h,numeric?3:10);
    const list=areas.length>16?[{x:0,y:0,w,h}]:areas;
    const step=canvas.height-8;
    if(!list.length)return list;
    if(numeric){
      ctx.font=digitsFont;
      ctx.textAlign="right";
    }
    const blocks=new Map<number,Box[]>();
    for(const r of list) {
      for(let top=r.y-r.y%step;top<r.y+r.h;top+=step) {
        const strip=blocks.get(top);
        if(strip)strip.push(r);
        else blocks.set(top,[r]);
      }
    }
    // 每条带只重放一次，固定原点使斜线和虚线的抗锯齿与全刷新一致。
    for(const [top,strip] of blocks) {
      face=numeric?digitsFont:"";
      alignment=numeric?"right":"";
      ctx.save();
      if(numeric && strip.length<=6 && strip[0]!.w<w){
        ctx.beginPath();
        for(const r of strip)ctx.rect(r.x-4,r.y-top,r.w+8,r.h+8);
        ctx.clip();
      }
      ctx.translate(0,4-top);
      ctx.scale(ratio,ratio);
      ctx.textBaseline="middle";ctx.lineJoin="round";
      let alpha=1;
      paint: for(const p of prior) {
        const topEdge=p.y*ratio-2,bottomEdge=topEdge+p.h*ratio+4;
        if(topEdge>top+step || bottomEdge<top)continue;
        const left=p.x*ratio-2,right=left+p.w*ratio+4;
        for(let i=0;i<strip.length;i++){
          const r=strip[i]!;
          if(left<=r.x+r.w && right>=r.x && topEdge<=r.y+r.h && bottomEdge>=r.y)break;
          if(i===strip.length-1)continue paint;
        }
        if(alpha!==p.alpha)ctx.globalAlpha=alpha=p.alpha;
        p.run();
      }
      ctx.restore();
      for(const r of strip) {
        const y=Math.max(r.y,top);
        const lines=Math.min(top+step,r.y+r.h)-y;
        const bytes=ctx.getImageData(r.x,4+y-top,r.w,lines).data;
        const buf=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
        if(r.w===w)pixels.set(buf,y*w*4);
        else for(let i=0;i<lines;i++)buf.copy(pixels,((y+i)*w+r.x)*4,i*r.w*4,(i+1)*r.w*4);
        if(bytes.buffer instanceof ArrayBuffer)bytes.buffer.transfer(0);
      }
    }
    return list;
  }
  function changed(w:number,h:number,limit:number) {
    const areas:Box[]=[];
    function include(p:Box) {
      const x=Math.max(0,Math.floor(p.x*ratio)-2),y=Math.max(0,Math.floor(p.y*ratio)-2);
      const end=Math.min(w,Math.ceil((p.x+p.w)*ratio)+2),base=Math.min(h,Math.ceil((p.y+p.h)*ratio)+2);
      if(end<=x || base<=y)return;
      const next={x,y,w:end-x,h:base-y};
      for(const a of areas) {
        const u=Math.min(a.x,x),v=Math.min(a.y,y);
        const dx=Math.max(a.x+a.w,end)-u,dy=Math.max(a.y+a.h,base)-v;
        if(dx*dy<=a.w*a.h+next.w*next.h+6400 && (dy<=Math.max(160,a.h,next.h) || dx<300)) {
          a.x=u;a.y=v;a.w=dx;a.h=dy;
          return;
        }
      }
      areas.push(next);
    }
    const same=(p:Paint,q:Paint)=>p.x===q.x && p.y===q.y && p.w===q.w && p.h===q.h && p.solid===q.solid && p.ink===q.ink && p.alpha===q.alpha;
    if(prior.length) {
      let i=0,j=0;
      while((i<prior.length || j<current.length) && areas.length<=64) {
        const p=prior[i],q=current[j];
        if(p && q && same(p,q)) {i++;j++;continue;}
        if(p && q && prior[i+1] && same(prior[i+1]!,q)) {include(p);i++;continue;}
        if(p && q && current[j+1] && same(p,current[j+1]!)) {include(q);j++;continue;}
        if(p?.digits && q?.digits && p.x===q.x && p.y===q.y && p.w===q.w &&
            p.digits.length===q.digits.length && p.ink.slice(0,-p.digits.length)===q.ink.slice(0,-q.digits.length)){
          let k=0;
          while(k<p.digits.length && p.digits[k]===q.digits[k])k++;
          const skip=k*(p.w-8)/p.digits.length;
          include({x:p.x+skip,y:p.y,w:p.w-skip,h:p.h});
          i++;j++;continue;
        }
        if(p?.solid && q?.solid && p.y===q.y && p.h===q.h && p.ink===q.ink && p.alpha===q.alpha &&
            p.x+p.w===q.x+q.w) {
          include({x:Math.min(p.x,q.x),y:p.y,w:Math.abs(p.w-q.w),h:p.h});
          i++;j++;continue;
        }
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
    // 累计量会同时改变很多行，优先合并多带像素最少的两片。
    while(areas.length>limit && areas.length<=64) {
      let cost=Infinity,first=0,second=0;
      let joined:Box|undefined;
      for(let i=0;i<areas.length;i++) for(let j=0;j<i;j++) {
        const a=areas[i]!,b=areas[j]!;
        const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
        const dx=Math.max(a.x+a.w,b.x+b.w)-x,dy=Math.max(a.y+a.h,b.y+b.h)-y;
        const extra=dx*dy-a.w*a.h-b.w*b.h;
        if(extra<cost){cost=extra;first=j;second=i;joined={x,y,w:dx,h:dy};}
      }
      areas[first]=joined!;
      areas.splice(second,1);
    }
    prior=current;
    current=[];
    return areas;
  }
  return {pen,render};
}
