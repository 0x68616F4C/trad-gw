import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { openStore } from "./index";

const feed = { module: "m", output: "x", params: {} };
const row = (at: number, v: Record<string, unknown>) => ({ at, known: at, v });

test("字段只追加，区分缺位和 null，旧行不补尾，盘口可还原", () => {
  const dir = mkdtempSync("/tmp/gw-fields-");
  const file = dir + "/data";
  let s = openStore(file, () => 50);
  try {
    const levels = Array.from({length:50}, (_,i) => [12345.678+i,123.45678]);
    const a = row(1,{ z:1, a:null });
    const b = row(2,{ a:null, bid:levels, ask:levels, ["__proto__"]:7 });
    s.add(feed,1,[{ ...row(0,{ skip:0 }), final:false },a,b]);
    s.close();
    s = openStore(file, () => 10);
    expect(s.add(feed,1,[a,b])).toBe(0);
    expect(s.add(feed,1,[{ ...b,v:{ ...b.v,z:null } },b])).toBe(2);
    expect(s.read(feed,[0,3])).toStrictEqual([a,b]);
    const other = { ...feed, output:"y" };
    s.add(other,1,[a]);
    expect(s.read(other,[0,3],{knownBy:49})).toEqual([]);
    const db = new Database(file,{readonly:true});
    try {
      expect(db.query("SELECT fields FROM feed ORDER BY id LIMIT 1").get())
        .toEqual({fields:'["z","a","bid","ask","__proto__"]'});
      expect(db.query("SELECT v,rev FROM fact WHERE feed=1 ORDER BY at,rev LIMIT 1").get())
        .toEqual({v:"[1,null]",rev:1});
      expect(db.query("SELECT origin FROM pragma_index_list('fact')").all()).toEqual([{origin:"pk"}]);
      expect(db.query("SELECT wr FROM pragma_table_list WHERE name='fact'").get()).toEqual({wr:1});
    } finally { db.close(); }
  } finally {
    s.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("整包搬走，重开去重，尾读不碰旧包", () => {
  const dir = mkdtempSync("/tmp/gw-pack-");
  const file = dir + "/data";
  let s = openStore(file, () => 10);
  const db = new Database(file);
  try {
    const rows = Array.from({length:3072}, (_,i) => row(i,{x:i}));
    s.keep(feed,true);
    s.add(feed,1,rows);
    s.close();
    s = openStore(file, () => 5000);
    expect(db.query("SELECT count(*) n FROM fact").get()).toEqual({n:0});
    expect(s.add(feed,1,rows)).toBe(0);
    s.keep(feed,false);
    s.add(feed,1,[row(1,{x:null})]);
    expect(s.read(feed,[1,2],{knownBy:4999})).toEqual([rows[1]!]);
    expect(s.read(feed,[1,2])).toEqual([row(1,{x:null})]);
    db.run("UPDATE pack SET data=x'00' WHERE lo=1024");
    expect(s.read(feed,[0,Infinity],{last:500})).toEqual(rows.slice(-500));
    expect(s.read(feed,[0,Infinity],{first:500})).toHaveLength(500);
    expect(s.read(feed,[2048,3072])).toEqual(rows.slice(-1024));
  } finally {
    db.close();
    s.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test("盘口压缩时插入迟到记录，搬包仍保留整批", async () => {
  const dir = mkdtempSync("/tmp/gw-book-");
  const file = dir + "/data";
  const s = openStore(file, () => 2000);
  const db = new Database(file);
  try {
    const ask = Array.from({length:50},(_,i) => [12345.678+i,i+0.01]);
    const rows = Array.from({length:1024},(_,i) => row(i+1,{ask,bid:ask}));
    const late = row(0,{bid:null});
    s.keep(feed,true);
    s.add(feed,1,rows);
    await new Promise<void>(resolve => setImmediate(resolve));
    s.add(feed,1,[late]);
    const count = db.query<{n:number},[]>("SELECT count(*) n FROM pack");
    for (let i = 0; i < 100 && !count.get()!.n; i++) await Bun.sleep(5);
    expect(count.get()!.n).toBe(1);
    expect(s.read(feed,[0,Infinity])).toStrictEqual([late,...rows]);
    expect(s.add(feed,1,[rows[0]!,late])).toBe(0);
  } finally {
    s.close();
    db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
