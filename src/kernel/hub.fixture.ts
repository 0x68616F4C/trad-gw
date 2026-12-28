import { openNet } from "../net/index";
import { openStore } from "../store/index";
import { openFake } from "../../test/fake/index";
import type { Feed, Item, Manifest, Span } from "../base/index";
import { openSource, type Source } from "./source";
import { openHub, type State } from "./hub";

const dir = import.meta.dir + "/../../test/fake/";
export const manifest: Manifest = await Bun.file(dir + "manifest.json").json();
export const code = await Bun.file(dir + "module.js").text();
export const m = 60000,
  end = 100 * m;
export const bars: Feed = { module: "fake", output: "candles", params: { symbol: "A", period: "1m" } };
export const book: Feed = { module: "fake", output: "book", params: { symbol: "B" } };
const clean: (() => Promise<void>)[] = [];
export async function cleanup() {
  while (clean.length) await clean.pop()!();
}
export async function until(ok: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (ok()) return;
    await Bun.sleep(5);
  }
  throw Error("等待超时，请检查供需状态");
}
export function start(independent = false) {
  let time = end;
  const now = () => time;
  const fake = openFake({ now, every: 0 }),
    store = openStore(":memory:", now);
  const net = openNet({ dial: () => fake.origin, now: () => (independent ? Date.now() : time + Date.now()) });
  const versions = new Map<string, Source>(),
    all: Source[] = [];
  function install(spec = manifest, js = code) {
    const version = { module: spec.name, n: all.length + 1, manifest: spec, code: js };
    const src = openSource({ version, net, now, allowed: new Set(["market.test"]) });
    versions.set(spec.name, src);
    all.push(src);
    return src;
  }
  install();
  const hub = openHub({ store, source: (name) => versions.get(name) ?? null, now });
  const log = () => fake.requests.filter((r) => r.url.includes("/bars")).map((r) => new URL(r.url).searchParams);
  clean.push(async () => {
    hub.close();
    net.close();
    await Promise.all(all.map((s) => s.close()));
    store.close();
    await fake.close();
  });
  return {
    hub,
    fake,
    store,
    install,
    log,
    select(src: Source) {
      versions.set("fake", src);
    },
    step(ms: number) {
      time += ms;
    }
  };
}
export function sink() {
  const rows: Item[] = [],
    states: State[] = [],
    spans: Span[][] = [];
  return {
    rows,
    states,
    spans,
    past(xs: Item[], c: Span[]) {
      rows.push(...xs);
      spans.push(c);
    },
    now(xs: Item[]) {
      rows.push(...xs);
    },
    state(s: State) {
      states.push(s);
    }
  };
}
