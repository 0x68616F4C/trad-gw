import { withUnit } from "./caption";
import type { Context } from "./types";
import { begin, decimals, digitsFont, range, type List } from "./list";
import { format } from "./scale";
import { font } from "./theme";

type Level = [number,number];

function levels(rows:Level[],offset:number,count:number) {
  // 累计从最优价算起，不能在滚动后从屏幕边缘重新开始。
  let sum=0;
  return rows.slice(0,offset+count).map(([price,size])=>({price,size,total:sum+=size})).slice(offset);
}

export function book(g:Context,s:List) {
  const {w,h,c}=begin(g,s);
  try {
    const v=s.items.at(-1)?.v;
    const ask=(v?.ask??[]) as Level[],bid=(v?.bid??[]) as Level[];
    const count=h<300?Math.max(1,Math.floor((h-132)/34)):Math.max(5,Math.floor((h-132)/50));
    const step=(h-132)/(2*count);
    const page=range(s,Math.max(ask.length,bid.length),count);
    const offers=levels(ask,page.offset,count),bids=levels(bid,page.offset,count);
    const max=Math.max(offers.at(-1)?.total??0,bids.at(-1)?.total??0);
    const rows=ask.concat(bid);
    const priceDigits=decimals(rows.map(r=>r[0]));
    const sizeDigits=decimals(rows.map(r=>r[1]));
    const width=w-32, col=width/3, middle=82+step*count+20;
    const inset=w>=380?6:0;
    const x=(i:number)=>16+col*i-inset;
    const labels=["价格","数量","累计"];
    for(const [i,title] of labels.entries())
      g.fillText(withUnit(title,i?s.units?.amount:s.units?.price),x(i+1),60,col-5);
    if(!v)return page;
    for(const [side,list,color,sign] of [["卖",offers,c.down,-1],["买",bids,c.up,1]] as const) {
      for(const [i,r] of list.entries()) {
        const y=middle+sign*(20+step*(i+0.5));
        const len=max?Math.round(width*r.total/max*s.ratio)/s.ratio:0;
        g.fillStyle=color;
        g.globalAlpha=0.14;
        g.fillRect(w-16-len,y-step/2,len,step-1/s.ratio);
        g.globalAlpha=1;
        if(w>=440) {
          g.textAlign="left";
          g.font=font.axis;
          g.fillStyle=c.muted;
          g.fillText(side+" "+(page.offset+i+1),16+inset,y);
          g.textAlign="right";
        }
        g.font=digitsFont;
        g.fillStyle=color;
        g.fillText(format(r.price,priceDigits),x(1),y,col-(w>=440?44:4));
        g.fillStyle=c.ink;
        g.fillText(format(r.size,sizeDigits),x(2),y,col-6);
        g.fillText(format(r.total,sizeDigits),x(3),y,col-6);
      }
    }
    g.fillStyle=c.grid;
    for(const y of [middle-20,middle+20])g.fillRect(16,y,width,1/s.ratio);
    g.fillStyle=c.muted;
    g.font=font.label;
    g.textAlign="left";
    g.fillText("价差",16+inset,middle);
    g.textAlign="right";
    const high=ask[0]?.[0],low=bid[0]?.[0];
    if(high!==undefined && low!==undefined) {
      const diff=high-low,percent=diff*200/(high+low);
      g.fillStyle=c.ink;
      g.font=font.title;
      g.fillText(format(diff,priceDigits),x(2),middle,col);
      g.font=digitsFont;
      g.fillStyle=c.muted;
      const places=Math.max(2,Math.min(12,1-Math.floor(Math.log10(Math.abs(percent)))));
      g.fillText(format(percent,places)+"%",x(3),middle,col-4);
    } else g.fillText("—",x(3),middle);
    return page;
  } finally {g.restore();}
}
