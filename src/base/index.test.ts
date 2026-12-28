import { expect, test } from "bun:test";
import { type Params, type ParamSpec, cleanParams, feedKey, feedOf, spanMs } from "./index";

test("多层输入和参数按键排序，保留特殊键", () => {
  const a = { module: "m", output: "x", params: { z: 2, a: true } };
  const b = { params: { a: true, z: 2 }, output: "x", module: "m" };
  const left = { ...a, from: { z: a, ["__proto__"]: { ...a, from: { y: a, x: b } } } };
  const right = { from: { ["__proto__"]: { from: { x: a, y: b }, ...b }, z: b }, ...b };
  expect(feedKey(left)).toBe(feedKey(right));
  expect(feedOf(feedKey(left))).toEqual(left);
  expect(feedKey(a)).not.toBe(feedKey({ ...a, params: { z: "2", a: true } }));
  for (const key of ["{", "null", '{"module":"m","output":"x","params":{"x":null}}'])
    expect(() => feedOf(key)).toThrow();
  expect(() => feedKey({ ...a, params: { n: Infinity } })).toThrow();
});

test("周期只收固定长度", () => {
  expect(["1s","1m","4h","1d","1w"].map(spanMs)).toEqual([1000,60000,14400000,86400000,604800000]);
  for (const p of ["1M","0m","-2h","1.5h","1h ","999999999999999d"]) expect(spanMs(p)).toBeNull();
});

test("默认值也必须符合声明，不从原型取值", () => {
  const rules: Record<string, ParamSpec> = { n: { type: "number", default: 0 }, p: { oneOf: ["1h"], default: "1h" }, s: "text" };

  expect(cleanParams(rules, { s: "" })).toEqual({ n: 0, p: "1h", s: "" });
  const bad: Params[] = [{}, { s: false }, { s: "", n: NaN }, { s: "", p: "1m" }, { s: "", constructor: 1 }];
  for (const v of bad) expect(() => cleanParams(rules, v)).toThrow();
  expect(() => cleanParams({ p: { oneOf: [1], default: "1" } }, {})).toThrow();
});
