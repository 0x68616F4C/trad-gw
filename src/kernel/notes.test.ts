import { expect, test } from "bun:test";
import { openStore } from "../store";
import { openNotes } from "./notes";

const hub = {
  async query(): Promise<never> {
    throw Error("不应补查");
  },
};

test("缺值、公式、数字和连续两次清除，重开不能复活已清除的标记", async () => {
  const store = openStore(":memory:");
  const feed = { module: "m", output: "line", params: {} };
  try {
    const notes = openNotes(store, hub);
    for (const text of ["涨了3", "高点９", "{price}", "来自٣"])
      expect(() => notes.add("a", feed, 0, text)).toThrow();
    notes.add("a", feed, 0, "第一条");
    await notes.add("b", feed, 0, "{value} {open} {change}");
    notes.forget("a");
    notes.add("a", feed, 0, "第二条");
    notes.forget("a");
    notes.add("a", feed, 0, "留下");
    store.add(feed, 1, [{ at: 0, known: 0, v: { value: 42 } }]);
    let texts: string[] = [];
    openNotes(store, hub)
      .watch(feed, (rows) => {
        texts = rows.map((x) => x.text);
      });
    expect(texts).toEqual(["— — —", "留下"]);
  } finally {
    store.close();
  }
});

test("换周期和重开都保留标记时的数，按源和计算参数隔离",async()=>{
  const store=openStore(":memory:");
  const h=3600000;
  const bars=(period:string,symbol="A")=>({module:"m",output:"bars",params:{symbol,period}});
  const line=(period:string,n=5,symbol="A")=>({module:"avg",output:"line",params:{n},from:{bars:bars(period,symbol)}});
  let value=42;
  const notes=openNotes(store,{async query(){
    return {items:[{at:h,known:h+1,final:false,v:{value}}],state:{is:"live",last:h},covers:[],asOf:h,next:null};
  }});
  try {
    await notes.add("a",line("1h"),h,"均值 {value}");
    value=51;
    const reopened=openNotes(store,hub);
    const sent:string[][]=[];
    reopened.watch(line("4h"),rows=>{
      expect(rows.map(r=>r.at)).toEqual([0]);
      sent.push(rows.map(r=>r.text));
    });
    expect(sent.at(-1)).toEqual(["1h · 均值 42"]);
    await notes.add("b",line("1h"),h,"新值 {value}");
    for(const f of [line("4h",6),line("4h",5,"B"),bars("4h"),{...line("4h"),output:"other"}])
      notes.watch(f,rows=>expect(rows).toEqual([]));
    notes.watch(line("1h"),rows=>expect(rows.map(r=>r.text)).toEqual(["均值 42","新值 51"])).drop();
    reopened.forget("a");
    expect(sent.at(-1)).toEqual(["1h · 新值 51"]);
  } finally {store.close()}
});

test("非整点标记按原周期取数，清除后迟回的查询不能复活",async()=>{
  const store=openStore(":memory:");
  const feed={module:"m",output:"bars",params:{period:"1h"}};
  const wait=Promise.withResolvers<void>();
  let start=-1;
  const notes=openNotes(store,{async query(_,f,[from]){
    start=from;
    await wait.promise;
    return {items:[{at:from,known:from+1,v:{close:10}}],state:{is:"live",last:from},covers:[],asOf:from,next:null};
  }});
  try {
    const work=notes.add("a",feed,3600123,"收 {close}");
    notes.forget("a");
    wait.resolve();
    await work;
    expect(store.sessions()).toEqual([]);
    expect(start).toBe(3600000);
  } finally {store.close()}
});

test("计算产出有自己的周期时，标记按产出而非输入对齐", async () => {
  const store = openStore(":memory:");
  const h = 3600000;
  const feed = { module:"avg", output:"line", params:{period:"4h"},
    from:{ bars:{module:"m",output:"bars",params:{period:"1h"}} } };
  try {
    store.add(feed, 1, [{at:0, known:4*h, v:{value:42}}]);
    const notes = openNotes(store, hub);
    await notes.add("a", feed, h, "均值 {value}");
    notes.watch(feed, rows => expect(rows).toEqual([{at:0,session:"a",text:"均值 42"}])).drop();
  } finally { store.close() }
});

test("标记写入前后输入键顺序不同也不会换周期",()=>{
  const store=openStore(":memory:");
  const bar=(period:string)=>({module:"m",output:"v",params:{period}});
  const a=bar("4h"),z=bar("1h");
  const feed={module:"calc",output:"v",params:{},from:{z,a}};
  try {
    const notes=openNotes(store,hub);
    notes.add("s",feed,3600000,"结论");
    for(const from of [{z,a},{a,z}])
      notes.watch({...feed,from},rows=>expect(rows).toEqual([{session:"s",at:0,text:"结论"}])).drop();
  }finally{store.close()}
});

test("计算继承首个输入周线时，供需与标记都以周一为起点",async()=>{
  const {align}=await import("./history");
  const day=86400000;
  const bars=(period:string)=>({module:"m",output:"v",params:{period}});
  const feed={module:"calc",output:"v",params:{},from:{z:bars("1h"),a:bars("1w")}};
  expect(align(feed,6*day,7*day)).toBe(4*day);
});
