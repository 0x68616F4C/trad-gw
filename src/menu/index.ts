import type { Feed, Params } from "../base/types";
import { layers } from "../draw";

export type Menu =
  | { block: "chart"; title: string; panes: { layers: { as: string; feed: Feed }[] }[] }
  | { block: "book"; title: string; feed: Feed }
  | { block: "table"; title: string; feed: Feed };

type Look = (feed: Feed) => { kind: string; unit: string; quote?: string } | string;
const depthLimit = 8;
const countLimit = 32;

function object(x: unknown, path: string, keys?: string[]) {
  if (!x || typeof x !== "object" || Array.isArray(x) ||
      (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null))
    throw Error(`${path} 请填对象${keys ? "，字段为 " + keys.join("、") : ""}，不能直接填行情数值`);
  if (keys) for (const k of Object.keys(x)) {
    if (!keys.includes(k)) throw Error(`请删除 ${path}.${k}，这里只能填 ${keys.join("、")}，行情数值由 feed 提供`);
  }
  return x as Record<string, unknown>;
}

function word(x: unknown, path: string) {
  if (typeof x !== "string" || !x.trim()) throw Error(path + " 请填非空文字");
  return x;
}

function list(x: unknown, path: string): unknown[] {
  if (!Array.isArray(x) || !x.length || x.length > countLimit)
    throw Error(`${path} 请填 1 到 ${countLimit} 项的数组，太多请拆成多张图`);
  return Array.from(x);
}

function parse(x: unknown, path: string, look: Look, depth = 1): { feed: Feed; kind: string; unit: string; quote?: string } {
  if (depth > depthLimit) throw Error(`${path} 数据最多嵌套 ${depthLimit} 层，请缩短 from 输入链`);
  const f = object(x, path, ["module", "output", "params", "from"]);
  const module = word(f.module, path + ".module");
  const output = word(f.output, path + ".output");
  const params: Params = Object.fromEntries(Object.entries(object(f.params, path + ".params")).map(([k,v]) => {
    if (typeof v !== "string" && typeof v !== "boolean" && !(typeof v === "number" && Number.isFinite(v)))
      throw Error(`${path}.params.${k} 请填文字、布尔值或有限数字`);
    return [k,v];
  }));
  const feed: Feed = { module, output, params };
  if (Object.hasOwn(f, "from")) {
    feed.from = Object.fromEntries(Object.entries(object(f.from, path + ".from")).map(([k,v]) =>
      [k, parse(v, path + ".from." + k, look, depth + 1).feed]));
  }
  const info = look(feed);
  if (typeof info === "string") throw Error(`${path} 找不到 ${feed.module}.${feed.output}，请核对数据和设置：${info}`);
  return { feed, ...info };
}

export function checkMenu(menu: unknown, look: Look): Menu {
  const { block } = object(menu, "菜单");
  if (block !== "chart" && block !== "book" && block !== "table")
    throw Error("block 请填 chart、book 或 table");
  const m = object(menu, "菜单", ["block", "title", block === "chart" ? "panes" : "feed"]);
  const title = word(m.title, "title");
  function resolve(x: unknown, path: string, kinds?: string[]) {
    const info = parse(x, path, look);
    if (kinds && !kinds.includes(info.kind))
      throw Error(`${path} 给的是 ${info.kind}，请换成 ${kinds.join(" 或 ")}，或改用匹配的画法`);
    return info;
  }
  if (block !== "chart")
    return { block, title, feed: resolve(m.feed, "feed", block === "book" ? ["book@1"] : undefined).feed };

  let count = 0;
  const panes = list(m.panes, "panes").map((pane, i) => {
    const path = `panes[${i}]`;
    const p = object(pane, path, ["layers"]);
    let unit: string | undefined;
    return { layers: list(p.layers, path + ".layers").map((layer, j) => {
      if (++count > countLimit) throw Error(`每张图最多 ${countLimit} 层，请分成多张图`);
      const key = `${path}.layers[${j}]`;
      const { as, feed } = object(layer, key, ["as", "feed"]);
      if (typeof as !== "string" || !Object.hasOwn(layers, as))
        throw Error(key + ".as 请填 " + Object.keys(layers).join("、"));
      const data = resolve(feed, key + ".feed", layers[as as keyof typeof layers].kinds);
      const axis = as === "dots" ? data.quote ?? data.unit : data.unit;
      if (unit !== undefined && unit !== axis)
        throw Error(`${key} 的单位「${axis}」与同格「${unit}」不同，请先换算或分成两格 panes`);
      unit = axis;
      return { as, feed: data.feed };
    }) };
  });
  return { block, title, panes };
}

export function menuGuide() {
  return [
    '图 {"block":"chart","title":"走势","panes":[{"layers":[{"as":"candles","feed":{"module":"m","output":"k","params":{}}}]}]}',
    '盘口 book 只接 book@1，表格 table 可接任意种类。写成 {"block":"book","title":"盘口","feed":{"module":"m","output":"depth","params":{}}}。',
    `feed 必填 module、output、params。计算数据可加 from，按输入名填完整 feed，含自身最多 ${depthLimit} 层。`,
    `只填以上字段，数值设置写进 params，禁止手填行情。每张图 1 到 ${countLimit} 层，每格至少一层，单位含周期须一致，否则换算或分格。`,
    ...Object.entries(layers).map(([key,l]) => `${key} ${l.name}（${l.kinds.join("、")}）：${l.about}。`),
  ].join("\n");
}
