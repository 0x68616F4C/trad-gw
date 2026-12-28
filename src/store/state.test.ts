import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { type Idea, openStore } from "./index";

test("重开后保留版本、许可、一直收和页面记录", () => {
  const dir = mkdtempSync("/tmp/gw-state-");
  const file = dir + "/data.db";
  const feed = { module: "m", output: "x", params: {} };
  const manifest = { name: "m", title: "行情", about: "", gives: {} };
  const draft = { manifest, code: "a", author: "ai", checks: { ok: true } };
  const menu = { feed };
  const selection = { feed, span: [1, 3] as [number, number] };
  const mark = { feed, at: 1, text: "原话", session: "s" };
  const idea: Idea = { menu, picks: [selection], marks: [mark], lines: ["甲", "乙", "丙"] };
  let s = openStore(file, () => 100);
  try {
    expect(s.saveVersion(draft)).toBe(1);
    s.activate("m", 1);
    expect(s.saveVersion({ ...draft, code: "b" })).toBe(2);
    expect(s.active("m")).toBe(1);
    s.activate("m", 2);
    s.hide("m", 2);
    s.permit("m", "example.org");
    s.keep(feed, true);
    s.block("b", "p", menu);
    s.pick("a", selection);
    s.mark(mark);
    s.idea("i", idea);
    s.idea("i", { ...idea, marks: [] });
    s.event("s", "添加标记");
    s.event("s", "保存想法");
    s.close();
    s = openStore(file);
    expect(s.active("m")).toBe(1);
    expect(s.versions("m")).toEqual([
      { ...draft, ver: 1, at: 100, hidden: false },
      { ...draft, code: "b", ver: 2, at: 100, hidden: true },
    ]);
    expect(() => s.activate("m", 3)).toThrow();
    s.activate("m", 2);
    expect(s.active("m")).toBe(2);
    expect(s.versions("m")[1]?.hidden).toBe(false);
    expect(s.permits("m")).toEqual([{ host: "example.org", at: 100 }]);
    s.revoke("m", "example.org");
    expect(s.permits("m")).toEqual([]);
    expect(s.kept()).toEqual([feed]);
    s.keep(feed, false);
    expect(s.kept()).toEqual([]);
    expect(s.blocks("p")).toEqual([{ id: "b", menu }]);
    expect(s.picks()).toEqual([{ id: "a", ...selection }]);
    expect(s.marks(feed)).toEqual([{ id: 1, ...mark }]);
    expect(s.ideas("i")).toEqual([{ at: 100, snapshot: idea }, { at: 100, snapshot: { ...idea, marks: [] } }]);
    expect(s.events()).toEqual(["添加标记", "保存想法"].map((action) => ({ who: "s", at: 100, action })));
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("退回跳过没有启用过的草稿", () => {
  const s = openStore(":memory:");
  try {
    const manifest = { name: "m", title: "行情", about: "", gives: {} };
    for (const code of ["a", "b", "c"]) s.saveVersion({ manifest, code, author: "ai", checks: [] });
    s.activate("m", 1);
    s.activate("m", 3);
    s.hide("m", 3);
    expect(s.active("m")).toBe(1);
    s.hide("m", 1);
    expect(s.active("m")).toBeNull();
  } finally {
    s.close();
  }
});

test("事件按 action 字面前缀取最近几条，保留时间顺序", () => {
  const store = openStore(":memory:");
  try {
    for (const text of ["x%1", "x%2", "xx3", "x%4", "y5"]) store.event("a", text);
    expect(store.events("x%", 2).map((e) => e.action)).toEqual(["x%2", "x%4"]);
    expect(store.events("x%")).toHaveLength(3);
    expect(store.events("", 1)[0]?.action).toBe("y5");
    expect(store.events("x", 0)).toEqual([]);
    expect(() => store.events("", -1)).toThrow();
  } finally {
    store.close();
  }
});
