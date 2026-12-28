import { afterEach, test, expect } from "bun:test";
import { cleanup, start, bars, m, end, sink, until } from "./hub.fixture";

afterEach(cleanup);

test("固定种子 500 步要、放、断线、换版，逐根和交易端核对", async () => {
  const { hub, store, fake, install, step, select } = start();
  const a = install(),
    b = install(),
    users: { drop(): void }[] = [];
  let seed = 8793,
    elapsed = 0;
  const advance = (ms: number) => {
    elapsed += ms;
    step(ms);
  };
  const roll = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const use = () => users.push(hub.use("u" + seed, bars, ((roll() % 30) + 60) * m, sink()));
  use();
  await until(() => store.covers(bars).length > 0);
  for (let i = 0; i < 500; i++) {
    const p = roll() % 10;
    if (p < 4) use();
    else if (p < 7 && users.length) users.splice(roll() % users.length, 1)[0]!.drop();
    else if (p === 7) fake.disconnect();
    else {
      select(roll() & 1 ? a : b);
      hub.changed("fake");
    }
    advance(1250);
    if (i % 25 === 24) {
      await Bun.sleep(35);
      advance(1500);
      await Bun.sleep(110);
      fake.tick();
    }
  }
  if (!users.length) use();
  advance(1500);
  await until(() => fake.symbols.length > 0);
  fake.tick();
  const to = end + Math.floor(elapsed / m) * m;
  await until(() => store.covers(bars).at(-1)?.[1] === to);
  const ranges = store.covers(bars);
  expect(ranges).toHaveLength(1);
  const from = ranges[0]![0];
  expect(from).toBeLessThan(90 * m);
  const expected: unknown = await (
    await fetch(fake.origin + "/bars?symbol=A&period=1m&from=" + from + "&to=" + to)
  ).json();
  if (
    !Array.isArray(expected) ||
    !expected.every((row) => Array.isArray(row) && row.length === 6 && row.every(Number.isFinite))
  )
    throw Error("历史格式不符");
  const actual = store.read(bars, [0, to]);
  expect(actual).toEqual(
    expected.map(([at, open, high, low, close, volume]) => ({
      at,
      known: at! + m,
      v: { open, high, low, close, volume }
    }))
  );
  for (const [lo, hi] of ranges) expect(store.read(bars, [lo, hi])).toHaveLength((hi - lo) / m);
  users.forEach((u) => u.drop());
  advance(30000);
  await until(() => !hub.list().length && !fake.connected);
  expect(fake.symbols).toEqual([]);
}, 5000);
