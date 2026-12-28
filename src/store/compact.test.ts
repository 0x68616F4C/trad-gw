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
