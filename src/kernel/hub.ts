import { cleanParams, feedKey, type Feed, type Item, type Span } from "../base/index";
import { kind, spanOf } from "../kinds/index";
import type { Store } from "../store/index";
import { alarm, type Source } from "./source";
import { Derived } from "./derived";
import { External } from "./external";
import { issues } from "./issues";
import type { Slot, State, Context, Plan, On } from "./slot";
export type { State } from "./slot";
type Options = { store: Store; source(module: string): Source | null; now(): number };
export type Hub = ReturnType<typeof openHub>;

export function openHub({ store, source, now }: Options) {
  const slots = new Map<string, Slot>();
  let closed = false;

  function plan(input: Feed, path: string[] = []): Plan {
    if (closed) throw Error("供需已关闭，请重新启动");
    if (path.includes(input.module)) throw Error("请去掉循环依赖：" + [...path, input.module].join(" → "));
    const src = source(input.module);
    if (!src) throw Error(`请先启用模块 ${input.module}`);
    const { gives, needs } = src.version.manifest;
    const out = gives[input.output];
    if (!Object.hasOwn(gives, input.output) || !out || !kind(out.kind))
      throw Error(`请检查产出 ${input.output} 和种类`);
    const feed: Feed = {
      module: input.module,
      output: input.output,
      params: cleanParams(out.params, input.params)
    };
    if (Object.keys(input.from ?? {}).some((k) => !needs || !Object.hasOwn(needs, k)))
      throw Error("请移除清单未声明的输入");
    const inputs = Object.fromEntries(
      Object.entries(needs ?? {}).map(([name, need]) => {
        const f = input.from?.[name];
        if (!f) throw Error(`请提供输入 ${name}`);
        const p = plan(f, [...path, input.module]);
        if (p.out.kind !== need.kind) throw Error(`${name} 是 ${p.out.kind}，请接 ${need.kind}`);
        return [name, p];
      })
    );
    if (needs) feed.from = Object.fromEntries(Object.entries(inputs).map(([name, p]) => [name, p.feed]));
    const width = spanOf(kind(out.kind)!, feed.params) ?? Object.values(inputs)[0]?.width ?? 0;
    return { feed, src, out, inputs, width };
  }

  function get(p: Plan): Slot {
    const key = feedKey(p.feed);
    let slot = slots.get(key);
    if (!slot) {
      slot = p.feed.from ? new Derived(ctx, p) : new External(ctx, p);
      slots.set(key, slot);
    }
    return slot;
  }
  function use(who: string, feed: Feed, from: number, on: On) {
    if (!Number.isSafeInteger(from)) throw Error("请填写整数毫秒起点");
    return get(plan(feed)).attach(who, from, on);
  }
  async function query(who: string, feed: Feed, span: Span) {
    if (!span.every(Number.isSafeInteger) || span[1] <= span[0]) throw Error("请给出起点早于终点的毫秒区间");
    const s = get(plan(feed));
    const done = Promise.withResolvers<void>();

    const edge = s.edge();
    const current = !!s.p.out.live && !!s.width && span[0] <= edge && edge < span[1];
    const check = (state: State) => {
      if (state.is === "error" || state.is === "off") done.reject(Error(state.why ?? "模块已停用，请重新启用"));
      if (state.is === "down") done.resolve();
      if (state.is !== "live") return;
      if (current && (state.last === null || state.last < edge)) return;
      if (s.historical || s.feed.from || s.p.out.past !== false || state.last !== null) done.resolve();
    };
    const sub = s.attach(
      who,
      span[0],
      {
        past() {},
        now() {
          check(s.state);
        },
        state: check
      },
      span[1]
    );
    const timeout = setTimeout(() => done.reject(Error("等待新数据超时，请检查模块和连接")), 30000);
    try {
      await done.promise;
      const key = span.join();
      let work = s.queries.get(key);
      if (!work) {
        work = s.materialize(span).finally(() => s.queries.delete(key));
        s.queries.set(key, work);
      }
      const items = await work;
      return { items, covers: s.covers(span), state: s.state, asOf: items.at(-1)?.at ?? null };
    } finally {
      clearTimeout(timeout);
      sub.drop();
    }
  }
  function always(feed: Feed, on: boolean) {
    const p = plan(feed);
    store.keep(p.feed, on);
    if (!on && !slots.has(feedKey(p.feed))) return;
    const s = get(p);
    s.always = on;
    if (on) s.need(s.edge());
    else s.release();
  }
  function changed(module: string) {
    const src = source(module);
    for (const s of slots.values()) {
      if (s.feed.module !== module) continue;
      if (src) s.change(src);
      else s.stop();
    }
  }
  function list() {
    return [...slots.values()].map((s) => ({
      feed: s.feed,
      key: s.key,
      state: s.state,
      always: s.always,
      who: [...new Set([...s.clients].map((c) => c.who).concat([...s.parents].map((p) => p.key)))]
    }));
  }
  const wake = alarm(now, () => {
    for (const s of slots.values()) s.tick();
    bad.flush();
  });
  const bad = issues(store, now, wake.at);
  const flush = alarm(Date.now, () => {
    for (const s of slots.values()) s.send();
  });
  const ctx: Context = { store, now, slots, get, wake: wake.at, flush: flush.at, bad: bad.add };
  function close() {
    closed = true;
    wake.cancel();
    flush.cancel();
    for (const s of slots.values()) s.stop();
    slots.clear();
    bad.flush(true);
  }
  for (const feed of store.kept()) {
    try {
      always(feed, true);
    } catch (e) {
      store.event(feedKey(feed), String(e));
    }
  }
  return { use, query, changed, always, list, close };
}
