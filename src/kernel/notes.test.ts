import { expect, test } from "bun:test";
import { openStore } from "../store";
import { openNotes } from "./notes";

const hub = {
  async query(): Promise<never> {
    throw Error("不应补查");
  },
};

test("缺值、公式、数字和连续两次清除，重开不能复活已清除的标记", () => {
  const store = openStore(":memory:");
  const feed = { module: "m", output: "line", params: {} };
  try {
    const notes = openNotes(store, hub);
    for (const text of ["涨了3", "高点９", "{price}", "来自٣"])
      expect(() => notes.add("a", feed, 0, text)).toThrow();
    notes.add("a", feed, 0, "第一条");
    notes.add("b", feed, 0, "{value} {open} {change}");
    notes.forget("a");
    notes.add("a", feed, 0, "第二条");
    notes.forget("a");
    notes.add("a", feed, 0, "留下");
    store.add(feed, 1, [{ at: 0, known: 0, v: { value: 42 } }]);
    let texts: string[] = [];
    openNotes(store, hub)
      .watch(feed, (rows) => {
        texts = rows.map((x) => x.text);
      })
      .update([]);
    expect(texts).toEqual(["42 — —", "留下"]);
  } finally {
    store.close();
  }
});

test("算出来的值和未收盘的值跨批保留，迟到的半根不能盖掉收盘", () => {
  const store = openStore(":memory:");
  const feed = { module: "m", output: "line", params: {} };
  try {
    const notes = openNotes(store, hub);
    notes.add("a", feed, 1, "{value}");
    notes.add("b", feed, 2, "{close}");
    let texts: string[] = [];
    const marks = notes.watch(feed, (rows) => {
      texts = rows.map((x) => x.text);
    });
    marks.update([{ at: 1, known: 1, v: { value: 42 } }]);
    marks.update([{ at: 2, known: 3, final: false, v: { close: 9 } }]);
    expect(texts).toEqual(["42", "9"]);
    marks.update([{ at: 2, known: 4, v: { close: 10 } }]);
    marks.update([{ at: 2, known: 5, final: false, v: { close: 8 } }]);
    expect(texts[1]).toBe("10");
  } finally {
    store.close();
  }
});

test("同刻共用一次补查，迟回的旧值和重复的实时值都不再推送", async () => {
  const store = openStore(":memory:");
  const feed = { module: "m", output: "line", params: {} };
  try {
    const ready = Promise.withResolvers<void>();
    let calls = 0;
    const notes = openNotes(store, {
      async query() {
        calls++;
        await ready.promise;
        return {
          items: [{ at: 1, known: 1, v: { value: 1 } }],
          state: { is: "live", last: 1 },
          covers: [],
          asOf: 1,
          next: null,
        };
      },
    });
    const sent: string[][] = [];
    const watch = notes.watch(feed, (rows) => sent.push(rows.map((x) => x.text)));
    watch.update([]);
    sent.length = 0;
    notes.add("a", feed, 1, "{value}");
    notes.add("b", feed, 1, "值{value}");
    watch.update([{ at: 1, known: 2, v: { value: 2 } }]);
    ready.resolve();
    await Bun.sleep(0);
    watch.update([{ at: 1, known: 3, v: { value: 2 } }]);
    expect(calls).toBe(1);
    expect(sent).toEqual([["2", "值2"]]);
  } finally {
    store.close();
  }
});
