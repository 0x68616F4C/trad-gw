import { test, expect } from "bun:test";
import { checkItem, identity, kind, kinds, spanOf } from "./index";
import type { Item } from "../base/types";

const params = { period: "1h" };
const cases: Record<string, Record<string, unknown>> = {
  candle: { open: 2, high: 3, low: 1, close: 3, volume: 0 },
  price: { last: 2, bid: 1, ask: 3 },
  book: { bid: [[2,1],[1,2]], ask: [[3,1],[4,1]] },
  trade: { price: 2, size: 1, side: "buy" },
  funding: { rate: -0.02, hours: 8 },
  value: { value: -1 },
  band: { upper: 2, mid: 0, lower: -2 },
  flow: { buy: 0, sell: 3 },
  liquidation: { price: 2, size: 1, side: "long" },
};
for (const [name, v] of Object.entries(cases)) test(name, () => {
  const k = kind(name + "@1")!;
  const multi = name === "trade" || name === "liquidation";
  const item: Item = { at: 3600000, known: 7200000, v, ...(multi ? { id: "1" } : {}) };
  const check = (x: unknown) => checkItem(k, params, x);
  expect(check(item)).toBeNull();
  const first = Object.keys(v)[0]!;
  for (const bad of [null, NaN, Infinity, "2", undefined])
    expect(check({ ...item, v: { ...v, [first]: bad } })).toBeTruthy();
  expect(check(null)).toBeTruthy();
  for (const bad of [{ v: {} }, { known: 1 }, { at: "1" }, { final: 0 }, { got: 1 }, { id: "" }, { v: null }, { v: { ...v, x: 2 } }])
    expect(check({ ...item, ...bad })).toBeTruthy();
  if (multi) {
    expect(check({ ...item, v: { ...v, side: "bad" } })).toBeTruthy();
    expect(check({ ...item, id: undefined })).toBeTruthy();
    expect(identity(k,item)).not.toBe(identity(k,{ ...item,id: "2" }));
  }
});

test("大小关系、方向和盘口", () => {
  const invalid = (name: string, ...patches: object[]) => {
    for (const patch of patches)
      expect(checkItem(kind(name + "@1")!, params, { at: 0, known: 3600000, v: { ...cases[name], ...patch } })).toBeTruthy();
  };
  invalid("candle", { high: 2 }, { low: 3 }, { turnover: -1 }, { volume: -1 });
  invalid("price", { bid: 3 });
  invalid("book", { ask: [[4,1],[3,1]] }, { bid: [[1,1],[2,1]] }, { bid: [[3,1]] },
    { ask: [[3,1],[3,2]] }, { bid: [[1,"2"]] }, { ask: [[4]] },
    { ask: Array.from({ length: 51 }, (_,i) => [i+4,1]) });
});

test("收盘时间与 UTC 周一", () => {
  expect(kinds()).toHaveLength(9);
  expect(kind("unknown")).toBeNull();
  const k = kind("candle@1")!;
  const item = { at: 0, known: 1, v: cases.candle };
  expect(checkItem(k, params, { ...item, known: 3600000, v: { ...item.v, turnover: 0 } })).toBeNull();
  expect(spanOf(k, params)).toBe(3600000);
  expect(checkItem(k, params, item)).toBeTruthy();
  expect(checkItem(k, params, { ...item, final: false })).toBeNull();
  expect(checkItem(k, params, { ...item, at: 1, known: 7200000 })).toBeTruthy();
  expect(checkItem(k, {}, item)).toBeTruthy();
  const monday = Date.UTC(2026,11,28);
  for (const at of [monday, monday+86400000])
    expect(checkItem(k, { period: "1w" }, { ...item, at, known: at+604800000 }) === null).toBe(at === monday);
});

test("同毫秒的成交编号必须能无损写入 UTF-8", () => {
  const trade = kind("trade@1")!;
  const check = (id: string) => checkItem(trade,{}, {id,at:1,known:1,v:cases.trade});
  expect(check("🐟")).toBeNull();
  for (const id of ["\ud800","\ud801"]) expect(check(id)).toBeTruthy();
});

test("上下轨可重合，不能反序", () => {
  const k = kind("band@1")!;
  const check = (mid: number) => checkItem(k, {}, {at:0,known:0,v:{upper:1,mid,lower:1}});
  expect(check(1)).toBeNull();
  expect(check(2)).toContain("upper");
  expect(check(0)).toContain("lower");
});
