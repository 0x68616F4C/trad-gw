import { test, expect } from "bun:test";
import { openFake } from "../../test/fake/index.ts";
import { openNet, type Say } from "./index.ts";
import { kind, checkItem } from "../kinds/index.ts";
import type { Item, Params, Manifest } from "../base/types.ts";

const file = (name: string) => Bun.file(import.meta.dir + "/../../test/fake/" + name);
const manifest: Manifest = await file("manifest.json").json();
const gate = { module: manifest.name, goes: manifest.goes!, allowed: new Set(["market.test"]) };
type Row = Item & {output: string; params: Params; lost?: boolean};
type Feed = {output: string; params: Params};
const sample: {
  history(a: Feed & { from: number; to: number; now: number }, gw: {json(url: string): Promise<unknown>}): Promise<Item[]>;
  live(a: Feed): Say;
  read(text: string, mem: object): Row[];
} = new Function(await file("module.js").text())();
const calc: {calc(a: {inputs: {book: Item[]}}): Item[]} = new Function(await file("calc.js").text())();
const hour = 3600000;
const params = { symbol: "A&?", period: "1h" };

test("同种子分段补历史结果一致，只给已收盘的", async () => {
  async function history(from: number, seed: number) {
    const fake = openFake({seed});
    const net = openNet({dial: () => fake.origin});
    try {
      return await sample.history({output:"candles",params,from,to:hour*5,now:hour*4+1}, {
        async json(url) { return JSON.parse((await net.http(gate,{url})).body) }
      });
    } finally { net.close(); await fake.close() }
  }
  const rows = await history(0,42);
  expect(rows).toHaveLength(4);
  expect(await history(hour,42)).toEqual(rows.slice(1));
  expect(await history(0,43)).not.toEqual(rows);
  for (const row of rows) expect(checkItem(kind("candle@1")!,params,row)).toBeNull();
});

test("三路行情，盘口漏包后重订，坏消息不污染记忆", async () => {
  let time = 5*hour-1;
  const fake = openFake({every:0,now:() => time});
  const net = openNet({dial: () => fake.origin});
  const mem = {}, rows: Row[] = [];
  let count = 0;
  async function received(n: number) {
    for (let i=0; i<100 && count<n; i++) await Bun.sleep(5);
    expect(count).toBe(n);
  }
  const on = {
    up(){}, down(){},
    text(_: string, epoch: number, text: string) { count++; rows.push(...sample.read(text,mem)) }
  };
  try {
    const book = net.join(gate,sample.live({output:"book",params:{symbol:"A"}}),on);
    net.join(gate,sample.live({output:"candles",params}),on);
    net.join(gate,sample.live({output:"trades",params:{symbol:"A"}}),on);
    await received(3);
    fake.garbage();
    fake.half();
    fake.send("null");
    time++;
    fake.tick();
    await received(10);
    expect(rows.length).toBe(7);
    expect(rows.some(r => r.final === true)).toBeTrue();
    for (const { output,params,...item } of rows)
      expect(checkItem(kind(manifest.gives[output]!.kind)!,params,item)).toBeNull();
    const books = rows.filter(r => r.output === "book");
    expect(books[1]!.v.bid).toEqual([[99,2],[98,2]]);
    expect(calc.calc({inputs:{book:books}})[0]!.v.value).toBe(2);
    fake.skip();
    fake.tick();
    fake.tick();
    await received(15);
    expect(rows.filter(r => r.lost)).toHaveLength(1);
    book.again();
    await received(16);
    expect(rows.at(-1)!.v).toEqual(books[0]!.v);
    expect(fake.opens).toBe(1);
  } finally { net.close(); await fake.close() }
});
