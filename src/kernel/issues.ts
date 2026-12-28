import type { Store } from "../store/index";

type Entry = { count: number; due: number };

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
        store.event(key, message, "machine");
      }
      if (!reasons.size) pending.delete(key);
    }
  }

  function add(key: string, reason: string) {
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
    } else {
      const due = now() + 60000;
      reasons.set(why, { count: 1, due });
      wake(due);
    }
  }

  return { add, flush };
}
