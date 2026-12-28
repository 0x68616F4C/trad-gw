import type { Item } from "../base/types";
import type { Context, Scene } from "./types";
import { header } from "./overlay";
import { font } from "./theme";

export type List = Pick<Scene,"w"|"h"|"ratio"|"theme"|"title"|"state"> & {
  items: Item[];
  offset: number;
  fields: string[];
  units?: {amount?:string;price?:string};
};

export const digitsFont='13px Menlo, "Courier New", monospace';

export function decimals(values:number[]) {
  let n=0;
  for (const v of values) {
    const text=String(v);
    const dot=text.indexOf("."),exp=text.indexOf("e");
    const end=exp<0?text.length:exp;
    const fraction=dot<0?0:end-dot-1;
    n=Math.max(n,exp<0?fraction:fraction-Number(text.slice(exp+1)));
  }
  return Math.min(20,n);
}

export function range(s:List,total:number,count:number) {
  const max=Math.max(0,total-count);
  return {offset:Math.min(max,Math.max(0,s.offset)),max};
}

export function begin(g:Context,s:List) {
  const w=s.w/s.ratio,h=s.h/s.ratio;
  const t=s.theme;
  const stale=s.state.tone==="stale" || s.state.tone==="off";
  const c=stale?{...t,up:t.muted,down:t.muted,gold:t.muted,ink:t.muted}:t;
  g.save();
  g.scale(s.ratio,s.ratio);
  g.globalAlpha=1;
  g.textBaseline="middle";
  g.textAlign="left";
  g.fillStyle=c.paper;
  g.fillRect(0,0,w,h);
  header(g,{...s,theme:c},w);
  g.fillStyle=c.grid;
  for(const y of [44,76])g.fillRect(16,y,w-32,1/s.ratio);
  g.textAlign="right";
  g.font=font.label;
  g.fillStyle=c.muted;
  if(!s.items.length) {
    g.textAlign="center";
    g.fillText("尚未收取",w/2,(h+76)/2);
    g.textAlign="right";
  }
  return {w,h,c};
}
