import { feedKey, type Feed, type Item, type Span } from "../base";
import type { Store } from "../store";
import type { Modules } from "./modules";

const fields = ["open", "high", "low", "close", "value", "change"];
function check(text: string) {
  if (/\p{N}/u.test(text)) throw Error("标记里请删掉数字，价格和涨幅用 {close}、{change} 等占位符");
  if (/[{}]/.test(text.replace(/\{(open|high|low|close|value|change)\}/g, "")))
    throw Error("标记只支持 " + fields.map((x) => "{" + x + "}").join("、"));
}

function fill(text: string, item?: Item) {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = item?.v;
    if (key === "change") {
      const a = v?.open;
      const b = v?.close;
      return typeof a === "number" && a && typeof b === "number"
        ? Number((((b - a) / a) * 100).toFixed(4)) + "%"
        : "—";
    }
    const n = v?.[key];
    return typeof n === "number" ? String(n) : "—";
  });
}

type Mark = { at: number; session: string; text: string };
type Point = { item?: Item; loading?: boolean };
type Listener = (marks: Mark[]) => void;

function group(store: Store, feed: Feed) {
  const listeners = new Set<Listener>();
  const points = new Map<number, Point>();
  let rows: Mark[] = [];
  let shown: Mark[] = [];

  function reload() {
    rows = store.marks(feed);
    const times = new Set(rows.map((row) => row.at));
    for (const at of points.keys()) if (!times.has(at)) points.delete(at);
    for (const at of times) if (!points.has(at)) points.set(at, {});
  }

  function publish() {
    const next = rows.map(({ at, session, text }) => ({
      at,
      session,
      text: fill(text, points.get(at)?.item),
    }));
    if (
      next.length === shown.length &&
      next.every((r, i) => r.at === shown[i]?.at && r.session === shown[i]?.session && r.text === shown[i]?.text)
    )
      return;
    shown = next;
    for (const send of listeners) send(shown);
  }

  let initial = true;
  function update(items: Item[]) {
    let changed = false;
    if (points.size)
      for (const item of items) {
        const point = points.get(item.at);
        if (!point) continue;
        const old = point.item;
        if (old && item.final === false && (old.final !== false || old.known > item.known)) continue;
        point.item = item;
        changed = true;
      }
    if (initial) {
      initial = false;
      for (const [at, point] of points) {
        if (!point.item && !point.loading) point.item = store.read(feed, [at, at + 1], { last: 1 })[0];
      }
      changed = true;
    }
    if (changed) publish();
  }

  reload();
  return {
    listeners,
    points,
    update,
    reload,
    publish,
    current: () => shown,
    has: (session: string) => rows.some((row) => row.session === session),
  };
}

export function openNotes(store: Store, hub: Pick<Modules["hub"], "query">) {
  const groups = new Map<string, ReturnType<typeof group>>();
  return {
    pick(id: string, feed: Feed, span: Span) {
      store.pick(id, { feed, span });
    },
    latest: store.lastPick,
    watch(feed: Feed, send: Listener) {
      const key = feedKey(feed);
      const g = groups.get(key) ?? group(store, feed);
      groups.set(key, g);
      g.listeners.add(send);
      if (!g.points.size || g.current().length) send(g.current());
      return {
        update: g.update,
        drop() {
          g.listeners.delete(send);
          if (!g.listeners.size) groups.delete(key);
        },
      };
    },
    add(session: string, feed: Feed, at: number, text: string) {
      check(text);
      store.mark({ session, feed, at, text });
      const g = groups.get(feedKey(feed));
      if (!g) return;
      g.reload();
      const point = g.points.get(at)!;
      if (point.loading) return;
      if (point.item || !text.includes("{")) return g.publish();
      point.loading = true;
      // 补查期间可能已经收到了更新的行情，或同一时刻的标记已被删掉。
      void hub
        .query(session, feed, [at, at + 1])
        .then(({ items }) => {
          point.item ??= items.findLast((item) => item.at === at);
        })
        .catch(() => {
          // 查不到仍保留原话，等行情到达再填。
        })
        .finally(() => {
          point.loading = false;
          if (g.points.get(at) === point) g.publish();
        });
    },
    forget(session: string) {
      store.forget(session);
      for (const g of groups.values()) {
        if (!g.has(session)) continue;
        g.reload();
        g.publish();
      }
    },
  };
}
