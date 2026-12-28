import {isDeepStrictEqual} from "node:util";
import type {Item} from "../../base";

export function same(a:Item,b:Item){
  if(a.at!==b.at||a.id!==b.id||(a.final===false)!==(b.final===false))return false;
  // 未走完的 known 由各自连接收包时盖章。
  if(a.final!==false&&a.known!==b.known)return false;
  if("turnover" in a.v&&!("turnover" in b.v)){
    const {turnover,...v}=a.v;
    return isDeepStrictEqual(v,b.v);
  }
  // 合约面值换算可能只差浮点数末位，价格和方向仍须完全相同。
  if(typeof a.v.size==="number"&&typeof b.v.size==="number"&&
    Math.abs(a.v.size-b.v.size)<=Number.EPSILON*Math.abs(a.v.size))
    return isDeepStrictEqual(a.v,{...b.v,size:a.v.size});
  return isDeepStrictEqual(a.v,b.v);
}
function compare(ref:Item[],got:Item[],all:boolean){
  const groups=new Map<number,Item[]>();
  for(const x of ref){
    if(!groups.has(x.at))groups.set(x.at,[]);
    groups.get(x.at)!.push(x);
  }
  const errors:{want?:Item;got?:Item}[]=[];
  const rest:Item[]=[];
  for(const x of got){
    const xs=groups.get(x.at),i=xs?.findIndex(y=>same(y,x))??-1;
    if(i<0)rest.push(x);
    else if(all)xs!.splice(i,1);
  }
  for(const x of rest)errors.push({want:all?groups.get(x.at)?.shift():groups.get(x.at)?.[0],got:x});
  if(all)for(const xs of groups.values())for(const want of xs)errors.push({want});
  return {ref:ref.length,got:got.length,bad:errors.length,examples:errors.slice(0,2)};
}
export const diff=(ref:Item[],got:Item[])=>compare(ref,got,true);
export const subset=(ref:Item[],got:Item[])=>compare(ref,got,false);

// 同一分钟的新旧连接会收到同一根，未收盘的画面允许合并。
export function missedCloses(raw:Item[],got:Item[]){
  return raw.filter(b=>b.final!==false&&!got.some(x=>same(b,x)));
}
