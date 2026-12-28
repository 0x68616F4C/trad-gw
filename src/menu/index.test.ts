import { test, expect } from "bun:test";
import { checkMenu, menuGuide } from "./index";
import { layers } from "../draw";
import type { Feed } from "../base/types";

const feed: Feed = { module: "m", output: "n", params: { n: 20 } };
const book = { block: "book" as const, title: "盘口", feed };
const line = { as: "line", feed };
const chart = (...layers: unknown[]) => ({ block: "chart", title: "价格", panes: [{ layers }] });
const look = (f: Feed) => ({ kind: "value@1", unit: f.output });
test("菜单只允许结构和设置，原始数值和多余字段都指出位置", () => {
  for (const bad of [{ ...book, color: 1 }, chart({ ...line, value: 2 }), chart({ ...line, feed: 10 }),
    chart({ ...line, feed: { ...feed, items: [] } }), chart({ ...line, feed: { ...feed, params: { x: null } } })])
    expect(() => checkMenu(bad, look)).toThrow(/color|value|feed|items|params/);
  expect(checkMenu(chart(line), look)).toEqual({block:"chart", title:"价格", panes:[{layers:[line]}]});
  expect(checkMenu(book, () => ({kind:"book@1", unit:""}))).toEqual(book);
  expect(checkMenu({...book, block:"table"}, look)).toEqual({...book, block:"table"});
});
test("种类、单位、数据缺失和递归深度", () => {
  expect(() => checkMenu(book, look)).toThrow(/book@1/);
  expect(() => checkMenu(chart({...line, as:"candles"}), look)).toThrow(/candle@1/);
  expect(() => checkMenu(chart({...line, as:"constructor"}), look)).toThrow(/line/);
  expect(() => checkMenu(chart(line, {...line, feed:{...feed, output:"k"}}), look)).toThrow(/换算.*分/);
  expect(() => checkMenu(chart(line), () => "请先启用 m")).toThrow(/请先启用 m/);
  let nested = feed;
  for (let i=0;i<20;i++) nested = {...feed, from:{x:nested}};
  expect(() => checkMenu(chart({...line, feed:nested}), look)).toThrow(/层/);
});
test("说明来自登记表", () => {
  const guide = menuGuide();
  expect(guide.length).toBeLessThanOrEqual(1500);
  for (const [key, layer] of Object.entries(layers))
    for (const s of [key, layer.name, layer.about, ...layer.kinds]) expect(guide).toContain(s);
});

test("衍生输入不存在时指出输入名，分格后可以用不同单位", () => {
  const derived = { ...line, feed: { ...feed, from: { price: { ...feed, module: "gone" } } } };
  expect(() => checkMenu(chart(derived), f => f.module === "gone" ? "请启用来源" : look(f)))
    .toThrow(/from.price.*请启用来源/);
  const panes = [{ layers: [line] }, { layers: [{ ...line, feed: { ...feed, output:"k" } }] }];
  expect(checkMenu({...chart(), panes}, look)).toMatchObject({ panes });
  expect(() => checkMenu(chart(...Array(33).fill(line)), look)).toThrow(/32/);
  expect(() => checkMenu(chart(), look)).toThrow(/layers/);
});

test("区间带使用 band@1", () => {
  const menu = chart({ as: "band", feed });
  expect(checkMenu(menu, () => ({kind:"band@1",unit:"元"}))).toMatchObject(menu);
  expect(menuGuide()).toContain("band@1");
});
