import type { Feed, Params, ParamSpec } from "./types";
export type * from "./types";

function record(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x)
    && (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
}

function isFeed(x: unknown): x is Feed {
  return record(x) && typeof x.module === "string" && typeof x.output === "string"
    && Object.keys(x).every(k => ["module","output","params","from"].includes(k))
    && record(x.params) && Object.values(x.params).every(v =>
      typeof v === "string" || typeof v === "boolean" || Number.isFinite(v))
    && (x.from === undefined || (record(x.from) && Object.values(x.from).every(isFeed)));
}

function checked(x: unknown): Feed {
  if (!isFeed(x)) throw new Error("请提供 module、output、params，from 中的每个输入也要是一份完整的数据定义");
  return x;
}

export function feedKey(feed: Feed): string {
  return JSON.stringify(checked(feed), (_, x: unknown) =>
    record(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
}

export function feedOf(key: string): Feed {
  let x: unknown;
  try { x = JSON.parse(key); }
  catch { throw new Error("请使用 feedKey 生成的 JSON 字符串"); }
  return checked(x);
}

const units: Record<string, number> = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };

export function spanMs(period: string): number | null {
  const match = /^([1-9]\d*)([smhdw])$/.exec(period);
  if (!match) return null;
  const ms = Number(match[1]) * units[match[2]!]!;
  return Number.isSafeInteger(ms) ? ms : null;
}

export function cleanParams(spec: Record<string, ParamSpec>, given: Params): Params {
  if (!record(given)) throw new Error("请用对象填写设置");
  for (const k of Object.keys(given)) {
    if (!Object.hasOwn(spec,k)) throw new Error(`请移除 ${k}，允许的设置为 ${Object.keys(spec).join("、") || "无"}`);
  }
  return Object.fromEntries(Object.entries(spec).map(([k, rule]) => {
    const opt = typeof rule === "object" && !Array.isArray(rule) ? rule : null;
    const val = Object.hasOwn(given,k) ? given[k] : opt?.default;
    const allowed = opt ? ("oneOf" in opt ? opt.oneOf : opt.type) : rule;
    const ok = Array.isArray(allowed) ? allowed.some(v => v === val)
      : allowed === "text" ? typeof val === "string" : typeof val === "number";
    if (!ok || val === undefined || (typeof val === "number" && !Number.isFinite(val))) {
      const hint = Array.isArray(allowed) ? JSON.stringify(allowed) : allowed === "text" ? "文字" : "有限数字";
      throw new Error(`${k} 请填${hint}`);
    }
    return [k, val];
  }));
}

// 只有标记和选区跨周期共享，行情订阅和存储仍用完整的 feedKey。
export function noteKey(feed: Feed): string {
  function strip({module, output, params: {period, ...params}, from}: Feed): Feed {
    return {module, output, params, from: from &&
      Object.fromEntries(Object.entries(from).map(([name, input]) => [name, strip(input)]))};
  }
  return feedKey(strip(feed));
}

export function firstInput<T>(inputs?: Record<string,T>): T | undefined {
  if (!inputs) return;
  const key = Object.keys(inputs).sort()[0];
  return key === undefined ? undefined : inputs[key];
}

export function sourcePeriod(feed: Feed): string | undefined {
  const {period} = feed.params;
  if (typeof period === "string" && spanMs(period)) return period;
  const input = firstInput(feed.from);
  return input && sourcePeriod(input);
}
