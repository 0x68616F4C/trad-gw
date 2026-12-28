import { noteKey, sourcePeriod, spanMs, type Feed, type Item, type Span } from "../base";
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
type Listener = (marks: ReturnType<Store["related"]>) => void;

function start(at: number, period?: string) {
  const width = period && spanMs(period);
  if (!width) return at;
  const offset = period.endsWith("w") ? 4 * 86400000 : 0;
  return Math.floor((at - offset) / width) * width + offset;
}

export function openNotes(store: Store, hub: Pick<Modules["hub"], "query">) {
  const pending = new Set<{session: string}>();
  const groups = new Map<string, Set<Listener>>();
  function publish(key: string) {
    const listeners = groups.get(key);
    if (!listeners) return;
    const rows = store.related(key);
    for (const send of listeners) send(rows);
  }
  return {
    pick(id: string, feed: Feed, span: Span) {
      store.pick(id, { feed, span });
    },
    latest: store.lastPick,
    watch(feed: Feed, send: (marks: Mark[]) => void) {
      const key = noteKey(feed);
      const period = sourcePeriod(feed);
      const listeners = groups.get(key) ?? new Set<Listener>();
      groups.set(key, listeners);
      const show: Listener = rows => {
        send(rows.map(({at, session, text, feed}) => {
          const original = sourcePeriod(feed);
          if (original && original !== period) text = original + " · " + text;
          return {at: start(at, period), session, text};
        }));
      };
      listeners.add(show);
      show(store.related(key));
      return {
        drop() {
          listeners.delete(show);
          if (!listeners.size) groups.delete(key);
        },
      };
    },
    add(session: string, feed: Feed, at: number, text: string) {
      check(text);
      function save(item?: Item) {
        store.mark({session, feed, at, text}, fill(text, item));
        publish(noteKey(feed));
      }
      if (!text.includes("{")) return save();
      const point = start(at, sourcePeriod(feed));
      const span: Span = [point, point + 1];
      const request = {session};
      pending.add(request);
      return hub.query(session, feed, span).then(
        ({items}) => items.findLast(item => item.at === point),
        () => store.read(feed, span, {last:1})[0],
      ).then(item => {
        if (pending.has(request)) save(item);
      }).finally(() => pending.delete(request));
    },
    forget(session: string) {
      for (const request of pending) if (request.session === session) pending.delete(request);
      const keys = store.forget(session);
      for (const key of keys) publish(key);
    },
  };
}
