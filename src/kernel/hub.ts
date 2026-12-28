import { cleanParams, feedKey, type Feed, type Span } from "../base/index";
import { kind, spanOf } from "../kinds/index";
import type { Store } from "../store/index";
import { alarm, type Source } from "./source";
import { Derived } from "./derived";
import { External } from "./external";
import { pageSize } from "./history";
import { issues } from "./issues";
import { page, type Slot, type Context, type Plan, type On } from "./slot";
export type { State } from "./slot";
type Options = { store: Store; source(module: string): Source | null; now(): number };
export type Hub = ReturnType<typeof openHub>;

export function depends(feed: Feed, name: string): boolean {
  return feed.module === name || Object.values(feed.from ?? {}).some((input) => depends(input, name));
}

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
    const p = plan(feed);
    const [from, to] = span;
    const end = p.width ? Math.min(from + pageSize * p.width, to) : to;
    const result = await get(p).query(who, [from, end], p);
    return page({ ...result, next: result.next ?? (end < to ? end : null) });
  }
  function always(feed: Feed, on: boolean) {
    const p = plan(feed);
    store.keep(p.feed, on);
    if (!on && !slots.has(feedKey(p.feed))) return;
    const s = get(p);
    s.always = on;
    if (on) s.need();
    else s.release();
  }
  function changed(module: string) {
    const src = source(module);
    for (const s of slots.values()) {
      if (s.readers.size && depends(s.feed, module)) s.invalidate();
      if (s.feed.module !== module) continue;
      try {
        if (src) s.change(src);
        else s.stop();
      } catch (e) {
        store.event(s.key, "切换模块失败：" + String(e), "machine");
      }
    }
  }
  function list() {
    return [...slots.values()].map((s) => ({
      feed: s.feed,
      key: s.key,
      state: s.state,
      always: s.always,
      who: [...new Set([
        ...[...s.clients, ...s.readers].map((c) => c.who),
        ...[...s.parents.keys()].map((p) => p.key)
      ])]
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
    for (const s of slots.values()) s.stop();
    wake.cancel();
    flush.cancel();
    slots.clear();
    bad.flush(true);
  }
  for (const feed of store.kept()) {
    try {
      always(feed, true);
    } catch (e) {
      store.event(feedKey(feed), String(e), "machine");
    }
  }
  return { use, query, changed, always, list, close };
}
