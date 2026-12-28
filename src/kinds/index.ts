import { spanMs, type Item, type Params } from "../base/index";
import candle from "./candle@1.json";
import price from "./price@1.json";
import book from "./book@1.json";
import trade from "./trade@1.json";
import funding from "./funding@1.json";
import band from "./band@1.json";
import value from "./value@1.json";
import flow from "./flow@1.json";
import liquidation from "./liquidation@1.json";

export type Kind = {
  name: string;
  measures: Record<string, string>;
  fields: Record<string, string | string[]>;
  optional?: string[];
  lte?: string[][];
  spread?: boolean;
  maxLevels?: number;
  identity: string[];
  span: string;
  close?: boolean;
  keep: string | number;
  keepEvery?: number;
  staleMs: number;
  rare?: boolean;
};

const list: Kind[] = [candle, price, book, trade, funding, value, band, flow, liquidation];

export function kinds(): Kind[] { return structuredClone(list); }
export function kind(name: string): Kind | null {
  return structuredClone(list.find(k => k.name === name) ?? null);
}

export function identity(k: Kind, item: Item): string {
  return k.identity.includes("id") ? `${item.at}:${item.id}` : String(item.at);
}

export function spanOf(k: Kind, params: Params): number | null {
  return k.span !== "none" && typeof params.period === "string" ? spanMs(params.period) : null;
}

function record(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x)
    && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
}

function positive(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x) && x > 0;
}

function levels(x: unknown, asc: boolean, max: number): string | null {
  if (!Array.isArray(x) || !x.length || x.length > max) return `请给出 1 到 ${max} 档`;
  let prev = asc ? 0 : Infinity;
  for (const pair of x) {
    if (!Array.isArray(pair) || pair.length !== 2 || !positive(pair[0]) || !positive(pair[1]))
      return "每档请写成 [价格, 数量]，两项都要是正数";
    if (asc ? prev >= pair[0] : prev <= pair[0]) return asc ? "卖价请严格递增" : "买价请严格递减";
    prev = pair[0];
  }
  return null;
}

function field(rule: string | string[], x: unknown, k: Kind): string | null {
  if (Array.isArray(rule)) return typeof x === "string" && rule.includes(x) ? null : `请填 ${rule.join(" 或 ")}`;
  if (rule === "ascending" || rule === "descending") return levels(x, rule === "ascending", k.maxLevels!);
  if (typeof x !== "number" || !Number.isFinite(x)) return "请填有限数字";
  if (rule === "positive" && x <= 0) return "请填正数";
  if (rule === "nonnegative" && x < 0) return "请填非负数";
  return null;
}

function best(x: unknown): number {
  return Array.isArray(x) ? x[0][0] : x as number;
}

export function checkItem(k: Kind, params: Params, item: unknown): string | null {
  if (!record(item)) return "请给出含 at、known、v 的对象";
  const multi = k.identity.includes("id");
  for (const key of Object.keys(item)) {
    if (!["at","known","v","final"].includes(key) && !(multi && key === "id")) return `请移除多余字段 ${key}`;
  }
  const { at, known, final, id, v } = item;
  if (multi && (typeof id !== "string" || !id.trim() || !id.isWellFormed())) return "id 请填非空且能用 UTF-8 表示的编号字符串";
  if ("final" in item && typeof final !== "boolean") return "final 请填布尔值";
  if (typeof at !== "number" || !Number.isSafeInteger(at)) return "at 请用整数毫秒";
  if (typeof known !== "number" || !Number.isSafeInteger(known) || known < at) return "known 请用不早于 at 的整数毫秒";
  const span = spanOf(k,params);
  if (k.span === "period" || (k.span === "optional" && "period" in params)) {
    if (!span) return "period 请填固定周期，如 1m、4h、1d、1w";
    // Unix 纪元是周四，周线从 UTC 周一开始。
    const origin = String(params.period).endsWith("w") ? 4 * 86400000 : 0;
    if ((at - origin) % span) return `at 请对齐 UTC 周期 ${params.period} 的起点`;
    if (k.close && final !== false && known < at + span) return "走完的 K 线 known 不能早于收盘";
  }
  if (!record(v)) return "v 请填字段对象";
  for (const key of Object.keys(v)) {
    if (!Object.hasOwn(k.fields,key)) return `请移除多余字段 v.${key}`;
  }
  for (const [key,rule] of Object.entries(k.fields)) {
    if (!Object.hasOwn(v,key) && k.optional?.includes(key)) continue;
    const error = field(rule,v[key],k);
    if (error) return `v.${key} ${error}`;
  }
  for (const pair of k.lte ?? []) {
    const a = pair[0]!, b = pair[1]!;
    if ((v[a] as number) > (v[b] as number)) return `v.${a} 不能高于 v.${b}`;
  }
  if (k.spread && best(v.bid) >= best(v.ask)) return "买一价必须低于卖一价";
  return null;
}

export { units, fieldUnits, needsSymbol, type Units, type Lookup } from "./units";
