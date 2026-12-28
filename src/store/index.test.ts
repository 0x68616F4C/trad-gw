import { test, expect } from "bun:test";
import { openStore } from "./index";
import type { Item } from "../base/types";

const feed = { module: "m", output: "o", params: {} };
const row = (at: number, value = at): Item => ({ at, known: at, v: { value } });
const rows = (start: number, by: number) => Array.from({ length: 10 }, (_,i) => row(start+i,by));
const span = [0,20] as [number,number];

test("退回连同收过的范围，晚写的旧版不覆盖新版", () => {
  const s = openStore(":memory:");
  try {
    s.add(feed,1,rows(1,1));
    s.cover(feed,1,[1,7]);
    s.cover(feed,1,[7,11]);
    s.add(feed,2,rows(6,2));
    s.cover(feed,2,[6,16]);
    expect(s.add(feed,1,[row(7,9),row(7,1)])).toBe(2);
    expect(s.read(feed,span)).toEqual([...rows(1,1).slice(0,5), ...rows(6,2)]);
    expect(s.covers(feed)).toEqual([[1,16]]);
    s.hide("m",2);
    expect(s.read(feed,span)).toEqual(rows(1,1));
    expect(s.covers(feed)).toEqual([[1,11]]);
    expect(s.gaps(feed,span)).toEqual([[0,1],[11,20]]);
    s.cover(feed,1,[13,30]);
    expect(s.gaps(feed,[5,17])).toEqual([[11,13]]);
    expect(s.gaps({ ...feed, output: "x" },span)).toEqual([span]);
  } finally { s.close(); }
});

test("修订按收到时间回看，写回原值仍是新修订", () => {
  let now = 10;
  const s = openStore(":memory:", () => now);
  try {
    const a = { ...row(1), v: { a: 1, b: 2 } };
    const b = row(1,4);
    expect(s.add(feed,1,[a,{ ...a, v: { b: 2,a: 1 } },{ ...row(2), final: false }])).toBe(1);
    expect(s.read(feed,span,{ knownBy: 9 })).toEqual([]);
    now = 20;
    expect(s.add(feed,1,[b,b])).toBe(1);
    expect(s.read(feed,span)).toEqual([b]);
    expect(s.read(feed,span,{ knownBy: 19 })).toEqual([a]);
    expect(s.read(feed,span,{ knownBy: 20 })).toEqual([b]);
    expect(s.read(feed,span,{ knownBy: 0 })).toEqual([]);
    now = 30;
    expect(s.add(feed,1,[a])).toBe(1);
    expect(s.read(feed,span)).toEqual([a]);
    expect(s.read(feed,span,{ knownBy: 25 })).toEqual([b]);
    expect(s.covers(feed)).toEqual([]);
  } finally { s.close(); }
});

test("乱序、同毫秒多笔、半开区间、末尾条数、整批回滚", () => {
  const s = openStore(":memory:");
  try {
    const a = { ...row(1), id: "a" }, b = { ...row(1), id: "b" };
    s.add(feed,1,[row(3),b,row(2),a]);
    expect(s.read(feed,[1,3])).toEqual([a,b,row(2)]);
    expect(s.read(feed,[1,3],{ last: 2 })).toEqual([b,row(2)]);
    expect(s.read(feed,span,{ last: 0 })).toEqual([]);
    const bad = { ...row(5), get v(): never { throw new Error("中断"); } };
    expect(() => s.add(feed,1,[row(4),bad])).toThrow();
    expect(s.read(feed,[4,6])).toEqual([]);
  } finally { s.close(); }
});

test("时钟回拨后的修订不能出现在首次收到之前", () => {
  let now = 20;
  const s = openStore(":memory:", () => now);
  try {
    s.add(feed,1,[row(1)]);
    now = 10;
    s.add(feed,1,[row(1,9)]);
    expect(s.read(feed,span,{knownBy:15})).toEqual([]);
    expect(s.read(feed,span)).toEqual([row(1,9)]);
  } finally { s.close() }
});
