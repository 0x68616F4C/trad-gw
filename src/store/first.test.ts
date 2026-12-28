import { expect, test } from "bun:test";
import { openStore } from "./index";

test("first 从早到晚选最新可见修订，按身份计数", () => {
  const store = openStore(":memory:", () => 0);
  const feed = { module: "m", output: "o", params: {} };
  const row = (at: number, id: string, known = at) => ({ at, id, known, v: { value: known } });
  try {
    store.add(feed, 1, [row(3,"a"), row(1,"b"), row(1,"a"), row(1,"a",4)]);
    store.add(feed, 2, [row(1,"a",5)]);
    expect(store.read(feed, [0,4], { first: 2 }).map(x => x.known)).toEqual([5,1]);
    expect(store.read(feed, [0,4], { first: 1, knownBy: 4 })).toEqual([row(1,"a",4)]);
    expect(store.read(feed, [0,4], { first: 0 })).toEqual([]);
  } finally { store.close(); }
});
