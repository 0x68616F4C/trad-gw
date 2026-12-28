import { firstInput, cleanParams, feedKey, type Feed, type Span } from "../base/index";
import { kind, spanOf, units } from "../kinds/index";
import type { Store } from "../store/index";
import { alarm } from "./alarm";
import type { Source } from "./source";
import { Derived } from "./derived";
import { External } from "./external";
import { pageSize } from "./history";
import { issues } from "./issues";
import { page, type Slot, type Context, type Plan, type On } from "./slot";
export type { State } from "./slot";
type Options = { error?: Context["error"]; store: Store; source(module: string): Source | null; now(): number };
export type Hub = ReturnType<typeof openHub>;

export function depends(feed: Feed, name: string): boolean {
  return feed.module === name || Object.values(feed.from ?? {}).some((input) => depends(input, name));
}

export function openHub({ store, source, now, error = (name, why) => store.event(name,why,"machine") }: Options) {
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
    if (!path.length) units(feed, name => source(name)?.version.manifest);
    const width = spanOf(kind(out.kind)!, feed.params) ?? firstInput(inputs)?.width ?? 0;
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
  const heavy = new Map<string, Feed>();
  const warning = "磁盘剩余不足 1 GB，已暂停后台收集盘口和成交，请腾出空间，网关会自动恢复";
  let paused = false, checkAt = -Infinity;
  function background(p: Plan, on: boolean) {
    if (!on && !slots.has(feedKey(p.feed))) return;
    const s = get(p);
    s.always = on;
    if (on) s.need();
    else if (paused && !s.wanted) s.stop();
    else s.release();
  }
  function space() {
    if (!heavy.size) return;
    if (now() >= checkAt) {
      checkAt = now() + 30000;
      try {
        const low = store.free() < 1024 ** 3;
        if (low !== paused) {
          paused = low;
          for (const feed of heavy.values()) {
            try { background(plan(feed), !low); }
            catch (e) { console.error("请检查模块是否启用", feedKey(feed), e); }
          }
          store.event("kernel", low ? warning : "磁盘空间已恢复，继续后台收集", "machine");
        }
      } catch (e) {
        console.error("磁盘检查或记录失败，请检查数据目录权限和剩余空间", e);
      }
    }
    wake.at(checkAt);
  }
  function always(feed: Feed, on: boolean) {
    const p = plan(feed);
    store.keep(p.feed, on);
    if (p.out.kind === "book@1" || p.out.kind === "trade@1") {
      const key = feedKey(p.feed);
      if (on) {
        heavy.set(key, p.feed);
        space();
        if (paused) return;
      } else heavy.delete(key);
    }
    background(p, on);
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
    const rows = [...slots.values()].map((s) => ({
      feed: s.feed,
      key: s.key,
      state: s.state,
      always: s.always,
      who: [...new Set([
        ...[...s.clients, ...s.readers].map((c) => c.who),
        ...[...s.parents.keys()].map((p) => p.key)
      ])]
    }));
    if (paused) for (const [key, feed] of heavy) {
      const row = rows.find(x => x.key === key);
      if (row) row.state = { ...row.state, why: [row.state.why, warning].filter(Boolean).join("。") };
      else rows.push({key, feed, state:{is:"off",last:null,why:warning},who:[],always:false});
    }
    return rows;
  }
  const wake = alarm(now, () => {
    space();
    for (const s of slots.values()) s.tick();
    bad.flush();
  });
  const bad = issues(store, now, wake.at);
  const flush = alarm(Date.now, () => {
    for (const s of slots.values()) s.send();
  });
  const ctx: Context = { error, store, now, slots, get, wake: wake.at, flush: flush.at, bad: bad.add };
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
