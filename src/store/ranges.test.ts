import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { openStore } from "./index";

const feed = { module: "m", output: "o", params: {} };

function disk(run: (path: string, db: Database) => void) {
  const dir = mkdtempSync("/tmp/gw-ranges-");
  const file = dir + "/data";
  const db = new Database(file);
  try {
    run(file, db);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test("批量连续、乱序、桥接和重复只留每版自己的并集", () =>
  disk((file, db) => {
    const s = openStore(file);
    try {
      for (let i = 0; i < 1000; i++) s.cover(feed, 1, [i, i + 1]);
      s.cover(feed, 1, [1002, 1010]);
      s.cover(feed, 1, [1000, 1002]);
      s.cover(feed, 1, [5, 1005]);
      s.cover(feed, 1, [1011, 1020]);
      s.cover(feed, 2, [1009, 1012]);
      expect(s.gaps(feed, [999, 1012])).toEqual([]);
      s.hide("m", 2);
      expect(s.gaps(feed, [1010, 1011])).toEqual([[1010, 1011]]);
      expect(s.covers(feed)).toEqual([[0, 1010], [1011, 1020]]);
      expect(db.query("SELECT count(*) n FROM cover").get()).toEqual({ n: 3 });
    } finally {
      s.close();
    }
  }));

test("新文件标明格式 7", () =>
  disk((file, db) => {
    openStore(file).close();
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 7 });
  }));

test("只读和可写都拒绝未来格式，不建表", () =>
  disk((file, db) => {
    db.run("PRAGMA user_version=8");
    expect(() => openStore(file).close()).toThrow(/格式.*8.*升级/);
    expect(() => openStore(file, { readonly: true }).close()).toThrow(/格式.*8.*升级/);
    expect(db.query("SELECT name FROM sqlite_master").all()).toEqual([]);
  }));

test.each([1,2,3,4,5,6])("旧格式 %i 不能被误当成新格式", (version) =>
  disk((file, db) => {
    db.run(`PRAGMA user_version=${version}`);
    expect(() => openStore(file).close()).toThrow(/格式.*请先备份/);
    expect(() => openStore(file, { readonly: true }).close()).toThrow(/格式.*请先备份/);
    expect(db.query("SELECT name FROM sqlite_master").all()).toEqual([]);
  }));

test("撤销收听推断时保留旧覆盖和本次核对，并按版隔离",()=>{
  const s=openStore(":memory:");
  try{
    s.cover(feed,1,[0,50]);
    s.cover(feed,1,[80,90]);
    s.cover(feed,2,[85,110]);
    const line=s.listen(feed,1,50);
    line.heard(100000);
    s.cover(feed,1,[120,150]);
    s.cover(feed,1,[140,200]);
    expect(s.covers(feed)).toEqual([[0,100000]]);
    line.discard();
    expect(s.covers(feed)).toEqual([[0,50],[80,110],[120,200]]);
    s.hide("m",2);
    expect(s.covers(feed)).toEqual([[0,50],[80,90],[120,200]]);
  }finally{s.close()}
});

test("每块只留最近二十版菜单，位置更新不算改图", () =>
  disk((file, db) => {
    const s = openStore(file);
    try {
      s.block("b", "blocks", {}, { title: "乙" });
      for (let i = 0; i < 23; i++) s.block("a", "blocks", {}, { title: String(i) });
      s.block("a", "blocks", { here: false });
      expect(db.query("SELECT menu FROM idea ORDER BY seq").values()).toEqual(
        ["乙", ...Array.from({ length: 20 }, (_, i) => String(i + 3))].map(title => [JSON.stringify({ title })]));
      expect(s.previous("a")).toEqual({ title: "21" });
      // 交上来一模一样的图不算改过，退回时跳过。
      s.block("a", "blocks", {}, { title: "22" });
      expect(s.previous("a")).toEqual({ title: "21" });
      expect(s.previous("b")).toBeUndefined();
      s.dropBlock("a");
      expect(s.previous("a")).toBeUndefined();
    } finally {
      s.close();
    }
  }));
