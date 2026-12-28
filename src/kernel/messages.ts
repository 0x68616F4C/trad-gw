import { cleanParams, feedKey, type Feed, type Item, type Span } from "../base/index";
import type { Box } from "../box/index";
import { checkItem, kinds, spanOf } from "../kinds/index";
import type { Joined } from "../net/index";
import type { Version } from "./source";

export type Listener = {
  items(items: Item[]): void;
  heard?(at: number): void;
  poll?(span: Span): void;
  up(): void;
  down(why: string, retryAt: number): void;
  bad(why: string): void;
};
export type Watch = {
  key: string;
  feed: Feed;
  on: Listener;
  joined?: Joined;
  line?: string;
  epoch?: number;
  lost?: boolean;
  next: number;
  busy?: boolean;
};
export function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
export const rules = new Map(kinds().map((k) => [k.name, k]));
export function valid(x: unknown, feed: Feed, version: Version): Item {
  const k = rules.get(version.manifest.gives[feed.output]!.kind)!;
  const why = checkItem(k, feed.params, x);
  if (why) throw Error(why);
  return x as Item;
}

export function messages(
  version: Version,
  watches: Set<Watch>,
  now: () => number,
  run: <T>(call: (b: Box) => Promise<T>) => Promise<T>
) {
  const { module, manifest } = version;
  type Batch = { line: string; epoch: number; texts: string[]; times: number[]; bytes: number };
  const batches = new Map<string, Batch>();
  function text(line: string, epoch: number, message: string) {
    if (watches.size === 1 && !batches.has(line)) {
      void read({ line, epoch, texts: [message], times: [now()], bytes: message.length });
      return;
    }
    let batch = batches.get(line);
    if (!batch || batch.epoch !== epoch) {
      batch = { line, epoch, texts: [], times: [], bytes: 0 };
      batches.set(line, batch);
      // 合并同一连接的密集推送，减少沙箱往返。每条仍用各自的收包时间。
      const group = batch;
      setTimeout(() => {
        if (batches.get(line) === group) void read(group);
      }, 24);
    }
    batch.texts.push(message);
    batch.times.push(now());
    batch.bytes += message.length;
    if (batch.bytes >= 500000 || batch.texts.length >= 256) void read(batch);
  }
  async function read({ line, epoch, texts, times }: Batch) {
    batches.delete(line);
    const targets = [...watches].filter((w) => w.line === line && w.epoch === epoch);
    const current = (w: Watch) => watches.has(w) && w.line === line && w.epoch === epoch;
    function report(s: string, key?: string) {
      for (const w of targets) {
        if (current(w) && (!key || w.key === key)) w.on.bad(s);
      }
    }
    try {
      if (!targets.length) return;
      const groups = await run((b) =>
        targets.some(current) ? b.read({ line, epoch, texts, now: times[0]! }) : Promise.resolve([])
      );
      for (const [index, rows] of groups.entries()) {
        const received = times[index]!;
        if (!Array.isArray(rows)) {
          report(record(rows) ? String(rows.error) : "请让 read 返回数组");
          continue;
        }
        for (const row of rows as unknown[]) {
          let key: string | undefined;
          try {
            if (!record(row) || typeof row.output !== "string" || !record(row.params))
              throw Error("请给实时数据填写 output 和 params");
            const { output, params, lost, ...body } = row;
            if (!Object.hasOwn(manifest.gives, output)) throw Error(`请在清单声明 ${output}`);
            const out = manifest.gives[output]!;
            key = feedKey({ module, output, params: cleanParams(out.params, params as Feed["params"]) });
            for (const w of targets) {
              if (key !== w.key || !current(w)) continue;
              if (lost === true) {
                if (!w.lost) {
                  w.lost = true;
                  w.on.down("序号中断，正在重新订阅", now());
                  w.joined?.again();
                }
                continue;
              }
              const type = rules.get(out.kind)!;
              if (!("known" in body) && typeof body.at === "number") {
                const span = spanOf(type, w.feed.params);
                body.known = body.final === false ? received : body.at + (span ?? 0);
              }
              const item = valid(body, w.feed, version);
              if (item.known > received) throw Error("known 晚于收包时间，请核对时间，尚未走完请标 final:false");
              if (!type.rare) w.next = received + type.staleMs + 1;
              if (w.lost) {
                w.lost = false;
                w.on.up();
              }
              w.on.items([item]);
            }
          } catch (e) {
            report(String(e), key);
          }
        }
      }
      // 只在这一批事实都已交付之后推进，强杀不能留下先于事实的覆盖。
      for (const w of targets) if (current(w) && !w.lost) w.on.heard?.(times.at(-1)!);
    } catch (e) {
      report(String(e));
    }
  }

  function pong(line: string, epoch: number) {
    const time = now();
    for (const w of watches)
      if (!w.lost && w.line === line && w.epoch === epoch) w.on.heard?.(time);
  }
  return { text, pong, forget: (line: string) => batches.delete(line), clear: () => batches.clear() };
}
