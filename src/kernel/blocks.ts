import { depends } from "./hub";
import { cleanParams, feedOf, type Feed, type Item } from "../base";
import { units, kind, spanOf, identity, type Kind } from "../kinds";
import { checkMenu } from "../menu";
import type { Store } from "../store";
import { id, number, row, word, type Block, type Hello, type Id, type Open, type Push, type Row } from "../door";
import type { Modules } from "./modules";
import { mergeItems, order } from "./history";
import { openNotes } from "./notes";

type DeskCall = (
  msg: ({ do: "open"; block?: string } & Open) | { do: "close" | "front"; where: string; block: string },
) => Promise<string>;
type Send = (message: Push, key?: string, started?: () => void) => void;

export function batch(type: Kind) {
  const pending = new Map<string, Item>();
  const limit = type.keep === "now" ? 1 : typeof type.keep === "number" ? type.keep : Infinity;
  return {
    add(items: Item[]) {
      mergeItems(type, pending, items);
      const rows = [...pending.values()].sort(order);
      for (let i = 0; i < rows.length - limit; i++) pending.delete(identity(type, rows[i]!));
      return rows.length > limit ? rows.slice(-limit) : rows;
    },
    clear() {
      pending.clear();
    },
  };
}

type Use = {
  feed: Feed;
  from: number;
  handle?: ReturnType<Modules["hub"]["use"]>;
  unwatch?: () => void;
};

type Options = { store: Store; modules: Modules; desk: DeskCall; argv: string[] };

export function openBlocks({ store, modules, desk, argv }: Options) {
  const notes = openNotes(store, modules.hub);
  type Saved = Block & { editor?: string };
  const blocks = new Map<string, Saved>();
  const views = new Set<ReturnType<typeof attach>>();
  const absent = new Set<string>();
  const background = new Set<string>();
  let last = Number(store.setting("lastBlock") ?? 0);
  for (const { id, menu } of store.blocks("blocks")) {
    last = Math.max(last, Number(id));
    if (menu) {
      const b = menu as Block;
      blocks.set(id, b);
      if (!b.here && b.where) absent.add(b.where);
    }
  }
  function look(feed: Feed, path: string[] = [], allowStopped = false): { kind: string; unit: string } {
    if (path.length >= 8 || path.includes(feed.module)) throw Error("请去掉循环依赖并把 from 缩短到 8 层以内");
    const lookup = (name:string) => modules.source(name)?.version.manifest ??
      (allowStopped ? modules.list().find((m) => m.name === name)?.manifest : undefined);
    const spec = lookup(feed.module);
    if (!spec) throw Error("请先启用模块 " + feed.module + "，用 find 查看可用数据");
    const out = spec.gives[feed.output];
    if (!out || !Object.hasOwn(spec.gives, feed.output))
      throw Error(`没有 ${feed.output}，请从 ${Object.keys(spec.gives).join("、")} 里选 output`);
    feed.params = cleanParams(out.params, feed.params);
    const type = kind(out.kind);
    if (!type) throw Error("请换用已登记的种类");
    if (type.span === "period" && !spanOf(type, feed.params)) throw Error("period 请填固定周期，如 1m 或 1h");
    const needs = spec.needs ?? {};
    for (const k of Object.keys(feed.from ?? {}))
      if (!Object.hasOwn(needs, k)) throw Error("请移除多余的 from." + k);
    for (const [k, need] of Object.entries(needs)) {
      const input = feed.from?.[k];
      if (!input || !Object.hasOwn(feed.from!, k)) throw Error("请提供 from." + k);
      if (look(input, [...path, feed.module], allowStopped).kind !== need.kind)
        throw Error(`from.${k} 请接 ${need.kind}`);
    }
    return { kind: out.kind, ...units(feed,lookup) };
  }
  function feed(x: unknown, allowStopped = false) {
    const f = feedOf(JSON.stringify(x));
    look(f, [], allowStopped);
    return f;
  }
  function save(b: Saved, menu?: Block["menu"]) {
    store.block(b.block, "blocks", b, menu);
    blocks.set(b.block, b);
  }
  function get(key: string) {
    const b = blocks.get(key);
    if (!b) throw Error("找不到块 " + key + "，请用 find 查看块编号");
    return b;
  }
  async function show(who: string, x: Row, origin?: Hello) {
    const old = x.block === undefined ? undefined : get(word(x.block, "block"));
    if (x.menu === null || x.menu === undefined) {
      if (old && !old.where && x.menu === null) {
        store.dropBlock(old.block);
        blocks.delete(old.block);
        return { block: old.block, where: "", here: false };
      }
      if (!old?.where) throw Error("请填要关闭或聚焦的 block 编号，新开块请给 menu");
      await desk({ do: x.menu === null ? "close" : "front", block: old.block, where: old.where });
      if (x.menu === null) {
        blocks.delete(old.block);
        store.dropBlock(old.block);
        absent.delete(old.where);
        background.delete(old.where);
        for (const v of views) if (v.h.block === old.block) v.clear();
      }
      return { block: old.block, where: old.where, here: x.menu !== null && old.here };
    }
    const menu = checkMenu(x.menu, (f) => look(f));
    word(menu.title, "title");
    const block = old?.block ?? String(++last);
    if (!old) store.setting("lastBlock", block);
    const prior = [...blocks.values()].reverse().find((b) => b.owner === who && b.here && b.where);
    const b: Saved = { block, menu, editor: who, owner: who, beside: prior?.where ?? who, version: 1, here: true };
    if (old) Object.assign(b, old, { menu, editor: who, version: old.version + 1 });
    save(b, menu);
    if (!old?.where) {
      try {
        b.where = await desk({
          do: "open",
          block,
          argv: [...argv, "block", block],
          label: menu.title,
          beside: b.beside,
          side: prior ? "below" : "right",
        });
        b.here = !absent.has(b.where);
        save(b);
      } catch (e) {
        b.here = false;
        save(b);
        throw Error(`菜单已保存为块 ${block}，请在开始页重开这块图。${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (old) for (const v of views) if (v.h.block === block) v.menu(b, v.h !== origin);
    return { block, where: b.where!, here: b.here };
  }
  function attach(h: Hello, who: string, send: Send, discard: (prefix: string) => void) {
    const uses = new Map<Id, Use>();
    let here = !absent.has(who);
    const prefix = (sub: Id) => "use:" + JSON.stringify(sub) + ":";
    function start(sub: Id, u: Use) {
      if (!here || u.handle) return;
      const k = prefix(sub);
      try {
        const pending = batch(kind(look(u.feed).kind)!);
        const marks = notes.watch(u.feed, (items) => {
          send({ do: "marks", feed: u.feed, items }, k + "marks");
        });
        u.unwatch = marks.drop;
        u.handle = modules.hub.use(who, u.feed, u.from, {
          past(items, covers) {
            send({ do: "past", sub, items, covers });
          },
          now(items) {
            send({ do: "now", sub, items: pending.add(items) }, k + "now", pending.clear);
          },
          state(state) {
            send({ do: "state", sub, state }, k + "state");
          },
        });
      } catch (e) {
        drop(sub);
        send({ do: "state", sub, state: { is: "error", last: null, why: String(e) } }, k + "state");
      }
    }
    function drop(sub: Id) {
      const u = uses.get(sub);
      if (!u) return;
      u.handle?.drop();
      u.handle = undefined;
      u.unwatch?.();
      u.unwatch = undefined;
      discard(prefix(sub));
    }
    function clear() {
      for (const sub of uses.keys()) drop(sub);
      uses.clear();
    }
    const view = {
      h,
      clear,
      visibility() {
        send({ do: "seen", here, visible: here && !background.has(who) }, "seen");
      },
      undo() {
        const block = word(h.block, "block");
        const menu = store.previous(block);
        if (menu !== undefined) return show(who, { block, menu: row(menu) }, h);
      },
      menu(b: Block, changed = false) {
        clear();
        send({ do: "menu", menu: b.menu, changed }, "menu");
      },
      seen(where: string, on: boolean) {
        if (who !== where) return;
        if (here === on) return view.visibility();
        here = on;
        view.visibility();
        for (const [sub, u] of uses) {
          if (!on) drop(sub);
          else start(sub, u);
        }
      },
      retry(name: string) {
        for (const [sub, u] of uses) {
          if (!u.handle && depends(u.feed, name)) start(sub, u);
        }
      },
      change(op: "use" | "more" | "drop", x: Row) {
        const sub = id(x.sub ?? x.id);
        if (op === "drop") {
          drop(sub);
          uses.delete(sub);
          return;
        }
        const from = number(x.from, "from");
        if (op === "more") {
          const u = uses.get(sub);
          if (!u) throw Error("请先用 use 订阅这个 sub");
          u.from = Math.min(u.from, from);
          u.handle?.more(from);
          return;
        }
        if (!uses.has(sub) && uses.size >= 32) throw Error("每块最多订阅 32 份，请先 drop");
        const u = { feed: feed(x.feed, true), from };
        drop(sub);
        uses.set(sub, u);
        start(sub, u);
      },
      close() {
        clear();
        views.delete(view);
      },
    };
    if (h.as === "block") {
      if (h.block) {
        const b = get(h.block);
        if (h.where && b.where !== h.where) {
          b.where = h.where;
          b.here = here;
          save(b);
        }
      }
      views.add(view);
    }
    return view;
  }
  return {
    attach,
    show,
    feed,
    notes,
    desk,
    get,
    list: (agent?: string) => [...blocks.values()].map(({ editor, ...b }) => {
      if (agent && (editor ?? (b.version === 1 ? b.owner : undefined)) !== agent)
        b.menu = { ...b.menu, title: "其他会话的块" };
      return b;
    }),
    unwatch() {
      for (const where of background) this.seen(where, true, true);
    },
    seen(where: string, on: boolean, visible: boolean) {
      if (on && !visible) background.add(where);
      else background.delete(where);
      if (on) absent.delete(where);
      else absent.add(where);
      for (const b of blocks.values())
        if (b.where === where && b.here !== on) {
          b.here = on;
          save(b);
        }
      for (const v of views) v.seen(where, on);
    },
    retry(name: string) {
      for (const v of views) v.retry(name);
    },
  };
}
