import type { Feed, Item, Span } from "../base";
import type { Store } from "../store";

const fields = ["open","high","low","close","value","change"];
function check(text: string) {
  if (/\p{N}/u.test(text)) throw Error("标记里请删掉数字，价格和涨幅用 {close}、{change} 等占位符");
  if (/[{}]/.test(text.replace(/\{(open|high|low|close|value|change)\}/g,"")))
    throw Error("标记只支持 " + fields.map(x=>"{"+x+"}").join("、"));
}

function fill(text: string, item?: Item) {
  return text.replace(/\{(\w+)\}/g, (_,key:string)=>{
    const v=item?.v;
    if (key==="change") {
      const a=v?.open, b=v?.close;
      return typeof a==="number" && a && typeof b==="number" ? Number(((b-a)/a*100).toFixed(4))+"%" : "—";
    }
    const n=v?.[key];
    return typeof n==="number"?String(n):"—";
  });
}

export function openNotes(store: Store) {
  return {
    pick(id:string,feed:Feed,span:Span) {
      store.pick(id,{feed,span});
    },
    latest:store.lastPick,
    add(session:string,feed:Feed,at:number,text:string) {
      check(text);
      store.mark({session,feed,at,text});
    },
    forget:store.forget,
    list(feed:Feed, fresh: Item[] = []) {
      const rows=store.marks(feed);
      const items=[];
      for (const r of rows) {
        const item=fresh.findLast(x=>x.at===r.at) ?? store.read(feed,[r.at,r.at+1],{last:1})[0];
        items.push({at:r.at,session:r.session,text:fill(r.text,item)});
      }
      return items;
    },
  };
}
