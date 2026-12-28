import type { Store } from "../store/index";

type Write = (why: string) => void;
type Entry = { count: number; due: number; notify?: Write };

export function issues(store: Store, now: () => number, wake: (at: number) => void) {
  const pending = new Map<string, Map<string, Entry>>();

  function flush(all = false) {
    for (const [key, reasons] of pending) {
      for (const [why, item] of reasons) {
        if (!all && item.due > now()) {
          wake(item.due);
          continue;
        }
        reasons.delete(why);
        const message = why + "（一分钟内 " + item.count + " 条）";
        if (!all && item.notify) item.notify(key + " " + message);
        else store.event(key, message, "machine");
      }
      if (!reasons.size) pending.delete(key);
    }
  }

  function add(key: string, reason: string, notify?: Write) {
    let why = reason.replace(/^第\s*\d+\s*条[：:]\s*/, "").slice(0, 1024);
    let reasons = pending.get(key);
    if (reasons && reasons.size >= 16 && !reasons.has(why)) why = "其他坏行";
    if ((reasons?.get(why)?.due ?? Infinity) <= now()) {
      flush();
      reasons = pending.get(key);
    }
    if (!reasons) pending.set(key, reasons = new Map());
    const item = reasons.get(why);
    if (item) {
      item.count++;
      item.notify ??= notify;
    } else {
      const due = now() + 60000;
      reasons.set(why, { count: 1, due, notify });
      wake(due);
    }
  }

  return { add, flush };
}

// 模块层也会包装 bad 并写事件。让它只收到汇总，未包装时由供需层落盘。
const collect = Symbol("汇总坏行");
const noop = () => {};
type Collector = (why: string, notify?: Write) => void;

export function grouped(add: Collector) {
  return { bad: noop, [collect]: add };
}

export function listener<T extends { bad: Write }>(on: T): T {
  if (!(collect in on) || typeof on[collect] !== "function") return on;
  const add = on[collect] as Collector;
  const notify = on.bad === noop ? undefined : on.bad;
  return { ...on, bad: (why: string) => add(why, notify) };
}
