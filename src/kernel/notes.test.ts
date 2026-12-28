import {expect,test} from "bun:test";
import { openStore } from "../store";
import { openNotes } from "./notes";

test("缺值、公式、数字和连续两次清除，重开不能复活已清除的标记",()=>{
  const store=openStore(":memory:");
  const feed={module:"m",output:"line",params:{}};
  try {
    const notes=openNotes(store);
    for(const text of ["涨了3","高点９","{price}","来自٣"]) expect(()=>notes.add("a",feed,0,text)).toThrow();
    notes.add("a",feed,0,"第一条");
    notes.add("b",feed,0,"{value} {open} {change}");
    notes.forget("a");
    notes.add("a",feed,0,"第二条");
    notes.forget("a");
    notes.add("a",feed,0,"留下");
    store.add(feed,1,[{at:0,known:0,v:{value:42}}]);
    expect(openNotes(store).list(feed).map(x=>x.text)).toEqual(["42 — —","留下"]);
  } finally {store.close();}
});
