import { Database } from "bun:sqlite";
import { schema } from "./schema";

import { expect, test } from "bun:test";
import { openStore } from "./index";

test("删除块和选区，按会话跨数据清标记，互不影响",()=>{
  const s=openStore(":memory:");
  try {
    const feed={module:"m",output:"x",params:{}};
    for(const id of ["a","b"]) {
      s.block(id,"p",{title:id});
      s.pick(id,{feed,span:[0,100]});
      for(const output of ["x","y"]) s.mark({feed:{...feed,output},at:0,text:"原话",session:id});
    }
    s.dropBlock("a");
    s.forget("b");
    expect(s.blocks("p")).toEqual([{id:"b",menu:{title:"b"}}]);
    expect(s.picks().map(x=>x.id)).toEqual(["b"]);
    for(const output of ["x","y"])
      expect(s.marks({...feed,output}).map(x=>x.session)).toEqual(["a"]);
  } finally {s.close();}
});

test("最新选区按最后一次操作，设置单独存放",()=>{
  const s=openStore(":memory:");
  try {
    expect(s.setting("ai")).toBeNull();
    s.setting("ai","test");
    expect(s.setting("ai")).toBe("test");
    expect(s.lastPick()).toBeNull();
    for(const id of ["a","z","a"]) s.pick(id,{feed:{module:"m",output:"x",params:{}},span:[0,1]});
    expect(s.lastPick()?.id).toBe("a");
    s.dropBlock("a");
    expect(s.lastPick()?.id).toBe("z");
  } finally {s.close();}
});

test("建库时就有 setting 表", () => {
  const db = new Database(":memory:");
  try {
    db.exec(schema);
    expect(db.query("SELECT * FROM setting").all()).toEqual([]);
  } finally {
    db.close();
  }
});
