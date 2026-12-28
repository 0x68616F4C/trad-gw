import { feedKey, type Feed, type Item, type Manifest, type Span } from "../base/index";
import { openBox, type Box } from "../box/index";
import { spanOf } from "../kinds/index";
import type { Net, Say } from "../net/index";
import { alarm } from "./alarm";
import { messages, record, rules, valid, type Watch, type Listener } from "./messages";
export { confirmPast } from "./history";
export type Version = { module: string; n: number; manifest: Manifest; code: string };
type Options = {
  version: Version;
  allowed: ReadonlySet<string>;
  net: Net;
  now(): number;
  inspect?(output: string, batch: Parameters<Box["read"]>[0], groups: unknown[]): void;
};
export type Source = ReturnType<typeof openSource>;

function checkSay(x: unknown): x is Say {
  return (
    record(x) &&
    typeof x.url === "string" &&
    Object.keys(x).every((k) => ["url", "join", "leave", "ping"].includes(k) && typeof x[k] === "string")
  );
}
export function openSource({ version, allowed, net, now, inspect }: Options) {
  const { module, manifest, n, code } = version;
  // 换版时两个沙箱的 mem 互相独立，各自需要一次 read。
  const gate = { module: module + "@" + n, allowed, goes: manifest.goes ?? { http: [], socket: [] } };
  type Subscription = Watch & { delay: number; stale: number; freshUntil: number };
  const watches = new Set<Subscription>();
  let box: Box | undefined;
  let loading: Promise<Box> | undefined;
  let closed = false;
  let jobs = 0;
  let idle = now();
  let retireWhenFree = false;
  let death = Promise.withResolvers<string>();
  let died = false;
  const host = import.meta.dir + "/../box/host.ts";

  async function launch() {
    if (died) {
      death = Promise.withResolvers<string>();
      died = false;
    }
    const built = Bun.main.startsWith("/$bunfs/");
    const child = await openBox({
      exec: [process.execPath, built ? "module" : host],
      reads: built ? [] : [host],
      http: (ask) => net.http(gate, ask),
      onRead: inspect && ((batch, groups) => {
        for (const w of watches) {
          if (w.line === batch.line && w.epoch === batch.epoch) inspect(w.feed.output, batch, groups);
        }
      })
    });
    if (closed) {
      await child.close();
      throw Error("模块已关闭，请重新启用");
    }
    box = child;
    child.gone.then((reason) => {
      if (box !== child) return;
      box = loading = undefined;
      death.resolve(reason);
      died = true;
      for (const w of watches) {
        w.joined?.leave();
        w.joined = undefined;
        w.line = undefined;
        w.next = now() + 1000;
        wake.at(w.next);
        w.on.down(reason, w.next);
      }
    });
    try {
      await child.load(code);
      return child;
    } catch (e) {
      await child.close();
      throw e;
    }
  }

  async function run<T>(call: (b: Box) => Promise<T>) {
    if (closed) throw Error("模块已关闭，请重新启用");
    jobs++;
    try {
      loading ??= launch().catch((e) => {
        loading = undefined;
        throw e;
      });
      return await call(await loading);
    } finally {
      jobs--;
      if (!jobs && !watches.size && !closed) rest(retireWhenFree);
    }
  }

  function spec(feed: Feed) {
    if (feed.module !== module || !Object.hasOwn(manifest.gives, feed.output))
      throw Error(`请检查 ${module} 的产出名 ${feed.output}`);
    const out = manifest.gives[feed.output]!;
    if (!rules.get(out.kind)) throw Error(`请在清单中换掉未知种类 ${out.kind}`);
    return out;
  }

  async function past(feed: Feed, [from, to]: Span) {
    spec(feed);
    const rows = await run((b) => b.history({ output: feed.output, params: feed.params, from, to, now: now() }));
    if (!Array.isArray(rows)) throw Error("请让 history 返回数组");
    const items: Item[] = [];
    const bad: string[] = [];
    rows.forEach((row: unknown, i) => {
      try {
        const item = valid(row, feed, version);
        if (item.at < from || item.at >= to) throw Error(`请只给 [${from}, ${to}) 内的数据`);
        if (item.known > now()) throw Error("known 晚于现在，请核对时间，尚未走完请标 final:false");
        items.push(item);
      } catch (e) {
        bad.push(`第 ${i + 1} 条：${e}`);
      }
    });
    return { items, bad };
  }

  async function calc(feed: Feed, inputs: Record<string, Item[]>) {
    spec(feed);
    const rows = await run((b) => b.calc({ output: feed.output, inputs, params: feed.params, now: now() }));
    if (!Array.isArray(rows)) throw Error("请让 calc 返回数组");
    // 同一时刻之前的输入才可能参与该点的计算，不能让模块自己把 known 写早。
    const lists = Object.values(inputs);
    const all = lists.length === 1 ? lists[0]! : lists.flat().sort((a, b) => a.at - b.at);
    const result: Item[] = [];
    let i = 0;
    let known = -Infinity;
    let partial = false;
    const point = (r: unknown): r is Record<string, unknown> & { at: number } =>
      record(r) && Number.isSafeInteger(r.at);
    if (!rows.every(point)) throw Error("请给计算结果填写整数毫秒 at");
    for (const row of rows.sort((a, b) => a.at - b.at)) {
      while (i < all.length && all[i]!.at <= row.at) {
        const x = all[i++]!;
        known = Math.max(known, x.known);
        partial ||= x.final === false;
      }
      if (!i) throw Error("请勿返回早于输入的计算结果");
      const item: Record<string, unknown> = { ...row, known };
      if (partial) item.final = false;
      result.push(valid(item, feed, version));
    }
    return result;
  }

  const stream = messages(version, watches, now, run);

  function detach(w: Watch) {
    const line = w.line;
    w.line = undefined;
    if (!line || line === "poll") return;
    for (const other of watches) if (other.line === line) return;
    stream.forget(line);
    // 不为清理启动新进程。退出中的沙箱已经丢弃了全部记忆。
    box?.forget(line);
  }

  async function start(w: Subscription) {
    const { feed, on } = w;
    const { live, kind } = spec(feed);
    const k = rules.get(kind)!, width = spanOf(k,feed.params);
    w.busy = true;
    w.next = Infinity;
    try {
      if (live === "socket") {
        const say = await run((b) => b.live({ output: feed.output, params: feed.params }));
        if (!watches.has(w)) return;
        if (!checkSay(say)) throw Error("请让 live 返回 url 和文字订阅指令");
        w.joined = net.join(gate, say, {
          text: stream.text, pong: stream.pong,
          up(line, epoch) {
            w.line = line;
            w.epoch = epoch;
            // 周期行情重连等有效数据，无周期事件可能一直没有下一条。
            w.lost = epoch > 1 && !!width && Number.isFinite(w.stale);
            w.next = now() + w.stale + 1;
            wake.at(w.next);
            if (!w.lost) on.up();
          },
          down(_, why, retry) {
            w.next = Infinity;
            detach(w);
            on.down(why, retry);
          }
        });
        if (!watches.has(w)) w.joined.leave();
      } else if (live) {
        const end = now();
        const window = width ? live.every + 2 * width : Math.max(2 * live.every, k.staleMs);
        const { items, bad } = await past(feed, [end - window, end + 1]);
        if (!watches.has(w)) return;
        w.next = end + live.every;
        bad.forEach(s => on.bad(s));
        for (const item of items) w.freshUntil = Math.max(w.freshUntil, item.known + w.stale);
        if (end >= w.freshUntil) {
          w.line = undefined;
          on.down("行情已停更，将自动重新查询", w.next);
        } else if (!w.line) {
          w.line = "poll";
          on.up();
        }
        if (items.length) on.items(items);
        if (!width && !bad.length) on.poll?.([end - window, end + 1]);
      } else on.up();
      w.delay = 1000;
    } catch (e) {
      if (!watches.has(w)) return;
      w.line = undefined;
      w.next = now() + w.delay;
      w.delay = Math.min(30000, w.delay * 2);
      on.down(String(e), w.next);
    } finally {
      w.busy = false;
      if (watches.has(w)) wake.at(w.next);
    }
  }

  function follow(feed: Feed, on: Listener) {
    if (closed) throw Error("模块已关闭，请重新启用");
    const out = spec(feed);
    const type = rules.get(out.kind)!;
    const stale = type.rare ? Infinity : type.staleMs;
    const w: Subscription = { stale, freshUntil: now() + stale, delay: 1000, key: feedKey(feed), feed, on, next: Infinity };
    retireWhenFree = false;
    watches.add(w);
    void start(w);
    return {
      stop(immediate = false) {
        if (!watches.delete(w)) return;
        detach(w);
        w.joined?.leave(immediate);
        if (!watches.size) {
          retireWhenFree = immediate;
          if (!jobs) rest(immediate);
        }
      }
    };
  }

  async function retire() {
    const child = box;
    box = loading = undefined;
    await child?.close();
  }
  function rest(immediate: boolean) {
    retireWhenFree = false;
    if (!box) return;
    if (immediate) void retire();
    else {
      idle = now() + 30000;
      wake.at(idle);
    }
  }
  const wake = alarm(now, () => {
    for (const w of watches)
      if (!w.busy) {
        if (w.next > now()) wake.at(w.next);
        else if (!w.joined || !w.line) void start(w);
        else {
          w.lost = true;
          w.next = now() + w.stale + 1;
          wake.at(w.next);
          w.on.down("行情已停更，正在重新订阅", w.next);
          try { w.joined.again(); }
          catch (e) {
            w.joined.leave();
            w.joined = undefined;
            detach(w);
            w.on.down(String(e), w.next);
          }
        }
      }
    if (box && !jobs && !watches.size) {
      if (now() >= idle) void retire();
      else wake.at(idle);
    }
  });

  async function close() {
    closed = true;
    wake.cancel();
    stream.clear();
    for (const w of watches) w.joined?.leave(true);
    watches.clear();
    death.resolve("模块已关闭");
    const pending = loading;
    await retire();
    await pending?.catch(() => {});
  }
  return { version, past, follow, calc, close, get gone() { return death.promise; } };
}
