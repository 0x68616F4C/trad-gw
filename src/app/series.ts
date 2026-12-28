import { spanMs, type Feed, type Item, type Output, type Span } from "../base";
import type { State } from "../door";
import { checkItem, kind, spanOf } from "../kinds";

type Range = {from:number;to:number};
type Query = (from:number,to:number)=>Promise<{items:Item[];covers:Span[];next:number|null}>;

function order(a: Item, b: Item) {
  return a.at - b.at || (a.id === b.id ? 0 : (a.id ?? "") < (b.id ?? "") ? -1 : 1);
}

function merge(spans:Span[]) {
  const merged: Span[]=[];
  for (const [a,b] of spans.sort((a,b)=>a[0]-b[0])) {
    const tail=merged.at(-1);
    if (tail && tail[1]>=a) tail[1]=Math.max(b,tail[1]);
    else merged.push([a,b]);
  }
  return merged;
}

export class Series {
  readonly type;
  readonly period;
  readonly weekly;
  items: Item[] = [];
  covers: Span[] = [];
  marks: {at:number; text:string}[] = [];
  private status: State = { is:"filling", last:null };
  get state() { return this.status; }
  set state(s:State) {
    this.status=s;
    if (s.covers) this.covers=s.covers;
  }
  from = Infinity;
  private page?: Range & {data:Series};
  private loading=false;

  visible(range:Range): {items:Item[];covers:Span[]} {
    const page=this.page;
    let covers=this.covers;
    const tail=covers.at(-1);
    const start=this.state.since===undefined ? tail?.[1] : this.state.since;
    if (!this.period && this.state.is==="live" && start!=null && start<range.to)
      covers=merge([...covers,[start,range.to]]);
    // 会漏的频道只能证明收到的那一刻，空白处仍画斜线。
    if (this.state.since===null) covers=merge([...covers,...this.items.map((x):Span=>[x.at,x.at+1])]);
    if (!page || range.from>=this.from || range.from>=page.to || range.to<=page.from) return {items:this.items,covers};
    if (range.to<=this.from) return page.data;
    return {
      items:page.data.items.concat(this.items),
      covers:page.data.covers.concat(covers)
    };
  }

  // 深翻不延长实时订阅，否则每次重连都会收到从最远一页到现在的所有数据。
  history(range:Range,query:Query) {
    const end=Math.min(this.from,Math.ceil(range.to));
    if (this.loading || range.from>=end ||
        (this.page && this.page.from<=range.from && this.page.to>=end)) return;
    const pad=(range.to-range.from)/4;
    const from=Math.max(0,Math.floor(range.from-pad));
    const to=Math.min(this.from,Math.ceil(end+pad));
    if (to<=from) return;
    this.loading=true;
    const load=async()=>{
      const data=new Series(this.feed,this.out,this.sub);
      for(let start=from;start<to;) {
        const {items,covers,next}=await query(start,to);
        data.add(items,covers);
        if (next==null) break;
        if (!Number.isSafeInteger(next) || next<=start || next>to || data.items.length>=12000)
          throw Error("这段数据太多，请放大后查看");
        start=next;
      }
      this.page={from,to,data};
    };
    return load().finally(()=>{this.loading=false;});
  }

  constructor(readonly feed:Feed, readonly out:Output, readonly sub:number) {
    const type = kind(out.kind);
    if (!type) throw Error("请检查模块产出的种类 " + out.kind);
    this.type = type;
    // 计算层可以只在输入上写周期，沿与供需层相同的首个输入向下找。
    let source:Feed|undefined=feed;
    let period=spanOf(type,feed.params);
    while (!period && source?.from) {
      source=Object.values(source.from)[0];
      period=spanMs(String(source?.params.period));
    }
    this.period=period;
    this.weekly=String(source?.params.period).endsWith("w");
  }

  add(batch: Item[], ranges?: Span[]) {
    if (!Array.isArray(batch) || (ranges !== undefined && (!Array.isArray(ranges) ||
      ranges.some(s => !Array.isArray(s) || s.length!==2 || !s.every(Number.isSafeInteger) || s[0]>=s[1]))))
      throw Error("请检查行情条目和覆盖区间");
    for (const x of batch) {
      const why = checkItem(this.type,this.feed.params,x);
      if (why) throw Error(why);
    }
    let changed = false;
    const spans = [...this.covers, ...ranges ?? []];
    const rows = this.items;
    for (const x of batch) {
      let lo = 0, hi = rows.length;
      while (lo < hi) {
        const mid = (lo+hi) >>> 1;
        if (order(rows[mid]!,x)<0) lo=mid+1;
        else hi=mid;
      }
      const old = rows[lo];
      if (old && order(old,x)===0) {
        if (old.final!==false && x.final===false ||
            old.final===false && x.final===false && old.known>x.known) continue;
        changed ||= (old.final===false)!==(x.final===false) || JSON.stringify(old.v)!==JSON.stringify(x.v);
        rows[lo]=x;
      } else {
        rows.splice(lo,0,x);
        changed=true;
      }
      // 实时消息没有 covers，未收盘的周期也要能看到，不能填平断线处。
      if (this.period && (!ranges || x.final===false)) spans.push([x.at,x.at+this.period]);
    }
    const merged=merge(spans);
    const limit = this.type.keep==="now" ? 1 : typeof this.type.keep==="number" ? this.type.keep : 12000;
    if (rows.length>limit) {
      rows.splice(0,rows.length-limit);
      while (merged.length && merged[0]![1]<=rows[0]!.at) merged.shift();
      if (merged.length) merged[0]![0]=Math.max(merged[0]![0],rows[0]!.at);
    }
    changed ||= JSON.stringify(this.covers)!==JSON.stringify(merged);
    this.covers=merged;
    return changed;
  }
}
