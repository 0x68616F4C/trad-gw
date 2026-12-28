import type { Span } from "../base";
import type { Layout, Scene } from "../draw";

type Mouse = {kind:"down"|"move"|"up"|"wheel"; x:number; y:number; dx?:number; dy?:number; button:number};

export class View {
  layout?: Layout;
  rows={offset:0,max:0};
  cursor?: Scene["cursor"];
  pick?: Span;
  pane=0;
  periods: {period:number|null;weekly:boolean}[]=[];
  space=false;
  private drag?: {x:number; from:number; pan:boolean};
  private end=0;
  private length=0;
  private latest=true;
  private step=1000;
  private offset=0;
  private live=0;

  get range() { return {from:this.end-this.length, to:this.end}; }

  reset(period:number|null,weekly:boolean,width:number,now:number) {
    this.rows={offset:0,max:0};
    this.step=period ?? 1000;
    this.offset=weekly ? 4*86400000 : 0;
    this.length=this.step*Math.max(24,Math.round((width-130)/8));
    this.latest=true;
    this.live=this.end=0;
    this.advance(now);
    this.cancel();
    this.cursor=undefined;
  }

  restore(pane:number,[from,to]:Span) {
    const target=this.periods[pane]!;
    const step=target.period ?? 1;
    const offset=target.weekly ? 4*86400000 : 0;
    const a=this.align(from,step,offset), b=this.align(to-1,step,offset)+step;
    this.pane=pane;
    this.pick=[a,b];
    if (a<this.range.from) {
      this.length=Math.max(this.length,b-a+2*this.step);
      this.move(Math.round((a+b+this.length)/2));
    }
  }

  advance(now:number) {
    const next=Math.max(this.live,this.align(now)+this.step);
    if (this.latest) this.end+=next-this.live;
    this.live=next;
  }

  private align(t:number,step=this.step,offset=this.offset) {
    return Math.floor((t-offset)/step)*step+offset;
  }

  blur() {
    if (this.drag && !this.drag.pan) this.pick=undefined;
    this.drag=undefined;
    this.cursor=undefined;
    this.space=false;
  }

  cancel() {
    this.drag=undefined;
    this.pick=undefined;
    this.space=false;
  }

  private move(to:number) {
    this.end=Math.max(this.offset+this.length,Math.min(to,Math.max(this.end,this.live)));
    this.latest=this.end===this.live;
  }

  scroll(dy:number) {
    const {offset,max}=this.rows;
    this.rows.offset=Math.max(0,Math.min(max,offset+Math.sign(dy)*3));
    return offset!==this.rows.offset;
  }

  mouse(m:Mouse) {
    const l=this.layout;
    if (!l) return false;
    const {x,y}=m;
    const pane=l.paneAt(y);
    const inside=pane!==null && x>=l.plot.x && x<l.plot.x+l.plot.w;
    const cursor=inside ? {x,y} : undefined;
    const moved=this.cursor?.x!==cursor?.x || this.cursor?.y!==cursor?.y;
    this.cursor=cursor;
    const frac=Math.min(1,Math.max(0,(x-l.plot.x)/l.plot.w));
    const time=this.range.from+frac*this.length;
    if (m.kind==="wheel") {
      if (m.dx) this.move(this.end+m.dx*this.length*0.08);
      else {
        this.length=Math.max(6*this.step,Math.min(3000*this.step,this.length*1.12**(m.dy??0)));
        // 最新一根在右边缘时，缩小仍要让光标下的时间不动。
        this.end=Math.max(this.offset+this.length,Math.min(this.live+this.length-this.step,time+(1-frac)*this.length));
        this.latest=this.end>=this.live;
      }
      return true;
    }
    if (m.kind==="down" && inside && m.button===0) {
      if (!this.space && time>=this.live) return moved;
      this.drag={x,from:time,pan:this.space};
      if (!this.space) this.pane=pane;
      this.space=false;
    }
    if (this.drag && (m.kind==="move" || m.kind==="up")) {
      const d=this.drag;
      if (d.pan) {
        this.move(this.end+(d.x-x)*this.length/l.plot.w);
        d.x=x;
      } else {
        const target=this.periods[this.pane];
        const step=target?.period ?? this.step;
        const offset=target?.period ? (target.weekly ? 4*86400000 : 0) : this.offset;
        const first=this.align(Math.min(d.from,time),step,offset);
        const last=this.align(Math.min(this.live-1,Math.max(d.from,time)),step,offset);
        this.pick=[first,last+step];
      }
      if (m.kind==="up") this.drag=undefined;
      return true;
    }
    return moved;
  }
}
