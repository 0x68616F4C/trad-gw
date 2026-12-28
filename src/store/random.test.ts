import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { Item, Span } from "../base/types";
import { openStore } from "./index";

type Entry = { item: Item; by: number; got: number };
const feed = { module: "m", output: "x", params: {} };
const same = (a: Item, b: Item) => a.at === b.at && a.id === b.id;

function visible(log: Entry[], hidden: Set<number>, [a,b]: Span, cutoff: number, last: number) {
  const rows: Entry[] = [];
  for (const entry of log) {
    const { item, by, got } = entry;
    if (hidden.has(by) || item.at < a || item.at >= b || got > cutoff || item.known > cutoff) continue;
    const i = rows.findIndex(r => same(r.item,item));
    if (i < 0) rows.push(entry);
    else if (by >= rows[i]!.by) rows[i] = entry;
  }
  return rows.map(r => r.item)
    .sort((x,y) => x.at-y.at || (x.id ?? "").localeCompare(y.id ?? ""))
    .slice(Math.max(0,rows.length-last));
}

test("随机五千步，逐步对照按写入顺序保存的数组", () => {
  let seed = 20261228;
  const pick = (n: number) => Math.floor(((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 2**32)*n);
  const dir = mkdtempSync("/tmp/gw-random-");
  const file = dir + "/data";
  const log: Entry[] = [];
  const hidden = new Set<number>();
  let now = 0, by = 1;
  const open = () => openStore(file,() => now);
  let s = open();
  try {
    const manifest = { name:"m", title:"行情", about:"", gives:{} };
    for (let i = 1; i <= 6; i++) s.saveVersion({manifest,code:String(i),author:"ai",checks:[]});
    for (let step = 1; step <= 5000; step++) {
      now = step+20-pick(20);
      const op = pick(20);
      if (op === 0) {
        s.close();
        s = open();
      } else if (op <= 3) {
        by = 1+pick(6);
        s.activate("m",by);
        hidden.delete(by);
      } else if (op <= 5) {
        const ver = 1+pick(6);
        s.hide("m",ver);
        hidden.add(ver);
      } else if (op <= 16) {
        const at = pick(8);
        const item: Item = { at, known:now+pick(30), v:{ [pick(3)]:pick(4), x:pick(2) ? null : 0 } };
        if (pick(3)) item.id = pick(2) ? "a" : "b";
        let batch = [item,item];
        if (op === 6) batch = [{...item,final:false}];
        if (op <= 9 && op > 6 && log.length) {
          const original = log[pick(log.length)]!;
          by = original.by;
          batch = [{...original.item,v:{}},original.item];
        }
        const before = log.length;
        for (const row of batch) {
          if (row.final === false) continue;
          const prev = log.findLast(r => r.by === by && same(r.item,row));
          if (!isDeepStrictEqual(prev?.item,row)) {
            log.push({ item:row, by, got:Math.max(now,log.at(-1)?.got ?? 0) });
          }
        }
        expect(s.add(feed,by,batch),`第 ${step} 步写入`).toBe(log.length-before);
      }
      const span: Span = op >= 17 ? [pick(5),5+pick(4)] : [0,8];
      const knownBy = op >= 17 ? pick(step+50) : Infinity;
      const last = op >= 17 ? pick(25) : Infinity;
      expect(s.read(feed,span,{knownBy,last}),`第 ${step} 步读取`)
        .toStrictEqual(visible(log,hidden,span,knownBy,last));
    }
  } finally {
    s.close();
    rmSync(dir,{recursive:true,force:true});
  }
},9500);

test("打包与逐行写入逐步对照，跨包重复、修订、换版和回看", async () => {
  let seed = 42, now = 0;
  const pick = (n: number) => Math.floor(((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 2**32)*n);
  const plain = openStore(":memory:", () => now);
  const packed = openStore(":memory:", () => now);
  const ids = ["a","😀","\ue000","09"];
  for (const s of [plain,packed]) for (let i = 1; i <= 3; i++) {
    s.saveVersion({manifest:{name:"m",title:"行情",about:"",gives:{}},code:String(i),author:"ai",checks:[]});
  }
  try {
    packed.keep(feed,true);
    for (let step = 0; step < 100; step++) {
      now = step+pick(8);
      const by = 1+pick(3);
      const batch = Array.from({length:65}, (): Item => {
        const at = pick(180);
        return { at, id:ids[pick(4)], known:at+pick(30), v:{ [pick(5)]:pick(9), x:null } };
      });
      if (step % 8 === 0) packed.keep(feed,step % 24 !== 8);
      for (const s of [plain,packed]) {
        if (step % 5 === 0) s.hide("m",by);
        if (step % 7 === 0) s.activate("m",by);
      }
      expect(packed.add(feed,by,batch)).toBe(plain.add(feed,by,batch));
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(packed.add(feed,by,batch.slice(-1))).toBe(0);
      const span: Span = [pick(60),120+pick(70)];
      const knownBy = pick(240);
      for (const opts of [{first:pick(50)},{last:pick(50),knownBy},{knownBy},{}]) {
        expect(packed.read(feed,span,opts),`第 ${step} 步`).toStrictEqual(plain.read(feed,span,opts));
      }
    }
  } finally {
    plain.close();
    packed.close();
  }
});
