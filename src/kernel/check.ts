import { isDeepStrictEqual } from "node:util";
import { cleanParams, type Feed, type Item, type Manifest, type Span } from "../base/index";
import { type Box, openBox } from "../box/index";
import { identity, type Kind, kind, spanOf } from "../kinds/index";
import type { Net } from "../net/index";
import { confirmPast, openSource, type Source } from "./source";
import { record } from "./messages";
import { align as edge } from "./history";
import { validate } from "./permit";

export type Check = { what: string; ok: boolean | null; say: string };
export type Report = { n: number; ok: boolean; live: boolean; checks: Check[] };
type Options = {
  name: string;
  manifest: unknown;
  code: string;
  allowed: Set<string>;
  now(): number;
  net: Net;
  signal: AbortSignal;
};
type Tape = { packets: Packet[]; bytes: number; seen: boolean };
type Packet = { text: string; now: number; epoch: number };
const show = (v: unknown) => JSON.stringify(v)?.slice(0, 400);

function functions(m: Manifest) {
  if (m.needs) return ["calc"];
  const outputs = Object.values(m.gives);
  const keys = [];
  if (outputs.some((o) => o.past !== false || typeof o.live === "object")) keys.push("history");
  if (outputs.some((o) => o.live === "socket")) keys.push("live", "read");
  return keys;
}

function compare(a: Item[], b: Item[], k: Kind, recent = Infinity) {
  const byId = new Map(b.map((x) => [identity(k, x), x]));
  if (byId.size !== b.length) throw Error("第二次有重复数据，请核对翻页边界");
  for (const [i, x] of a.entries()) {
    const id = identity(k, x);
    const y = byId.get(id);
    if (!y && x.at >= recent) continue;
    if (!isDeepStrictEqual(x, y)) {
      throw Error(`第 ${i + 1} 条 at=${x.at} 不一致：${show(x)} 和 ${show(y) ?? "缺失"}，请检查翻页和字段换算`);
    }
    byId.delete(id);
  }
  for (const extra of byId.values()) {
    if (extra.at < recent) throw Error(`第二次多了 at=${extra.at}，请检查翻页边界和数据来源`);
  }
}

const grace = 120000;

export async function match(source: Source, feed: Feed, item: Item, width: number, now: number) {
  const { items, bad } = await source.past(feed, [item.at, item.at + width]);
  const past = items.find((x) => x.at === item.at && x.final !== false);
  if (!bad.length && !past && now - item.at - width < grace) return false;
  if (bad.length || !past || !isDeepStrictEqual(past.v, item.v)) {
    throw Error(
      `at=${item.at} 实时收盘 ${show(item.v)}，历史 ${
        show(past?.v) ?? bad[0] ?? "缺失"
      }，请统一 read 和 history 的字段及收盘判断`,
    );
  }
  return true;
}

async function history(src: Source, feed: Feed, span: Span, time: number, width: number | null) {
  const recent = width ? edge(feed, time - grace, width) : Infinity;
  let original: number | undefined;
  let recovered: Item | undefined;
  // confirmPast 会合并补回的行，检查翻页还需要区分初次取到和补问才取到的行。
  const probe: Source = {
    ...src,
    async past(f, range) {
      const result = await src.past(f, range);
      if (original === undefined) original = result.items.reduce((n, x) => x.final === false ? n : n + 1, 0);
      else recovered ??= result.items.find((x) => x.final !== false && x.at < recent);
      return result;
    },
  };
  const { items, bad, empty } = await confirmPast(probe, feed, span, time);
  const rows = items.filter((x) => x.final !== false);
  if (!bad.length && recovered) {
    throw Error(`要了 600 根，只给了 ${original} 根，单独问却有 at=${recovered.at}，请继续翻页到 from 并检查页间边界`);
  }
  const absent = width ? empty.reduce((n, [a, b]) => n + (b - a) / width, 0) : 0;
  let say = `走完的有 ${rows.length} 条`;
  if (absent) say += `，少了 ${absent} 根，单独问过也没有`;
  if (width && original !== undefined && original + absent < 600) say += "，最近 2 分钟刚收盘的历史可能还没发布";
  return { rows, bad, say, recent };
}

function rules(bad: string[], live = false, count?: number) {
  const first = bad[0];
  if (!first) return;
  let hint = "请按种类修正字段";
  if (first.includes("请只给")) {
    hint = count !== undefined && count < 600
      ? `区间里只剩 ${count} 根，请检查 at 是否提前了一个周期，直接使用开盘时间`
      : "已越过 [from,to) 区间边界，翻页到 from 就停，并过滤多余的数据";
  } else if (first.includes("at 请")) {
    hint = live ? "请用原文里的周期起点做 at，不能用收到消息的时间" : "请把 at 从秒换算为毫秒，并对齐 UTC 周期";
  } else if (first.includes("正数")) hint = "请检查是否把 null 或空字符串转成了 0，先判断空值再转数字";
  else if (first.includes("收盘")) hint = "请写 known=at+周期，尚未走完请标 final:false";
  else if (first.includes("不能高于")) hint = "请核对 high 和 low 的列序";
  throw Error(first + "；" + hint);
}

function volumeCheck(k: Kind, rows: Item[]) {
  if (k.name !== "candle@1") return;
  for (const { at, v: { volume, turnover, high, low } } of rows) {
    if (typeof volume !== "number" || typeof high !== "number" || typeof low !== "number") continue;
    if (!volume && high > low) {
      throw Error(`at=${at} 价格从最低 ${low} 到最高 ${high}，volume 却为 0；缺值请拒收，来源没有成交量就别给 volume`);
    }
    if (typeof turnover !== "number") continue;
    // 在金额上留舍入余量，量越小，折算到均价的余量越大。
    const margin = 1e-8 + turnover * 1e-10;
    if (turnover < low * volume - margin || turnover > high * volume + margin) {
      throw Error(`at=${at} 成交额 ${turnover} ÷ 成交量 ${volume} 不在 [${low}, ${high}]，请核对列序、合约张数和币数的换算`);
    }
  }
}

function inputs(m: Manifest, time: number): Record<string, Item[]> {
  let seed = 17;
  const next = () => (seed = seed * 16807 % 2147483647);
  return Object.fromEntries(
    Object.entries(m.needs!).map(([key, need]) => {
      const k = kind(need.kind)!;
      const rows = Array.from({ length: 600 }, (_, i) => {
        const at = (Math.floor(time / 60000) - 600 + i) * 60000;
        const price = 100 + next() % 97;
        const size = 1 + next() % 30;
        const v: Item["v"] = {};
        for (const [field, rule] of Object.entries(k.fields)) {
          if (Array.isArray(rule)) v[field] = rule[next() % rule.length];
          else if (rule === "ascending") v[field] = [[price + 1, size]];
          else if (rule === "descending") v[field] = [[price - 1, size]];
          else if (["high", "ask", "upper"].includes(field)) v[field] = price + 2;
          else if (["low", "bid", "lower"].includes(field)) v[field] = price - 2;
          else if (field === "open") v[field] = price - 1 + next() % 3;
          else if (field === "turnover") v[field] = price * size;
          else if (["volume", "size", "buy"].includes(field)) v[field] = size;
          else v[field] = price;
        }
        return { at, known: at + 60000, v, ...(k.identity.includes("id") ? { id: String(i) } : {}) };
      });
      return [key, rows];
    }),
  );
}

async function sample(src: Source, feed: Feed, k: Kind, tape: Tape, o: Options) {
  o.signal.throwIfAborted();
  const { packets } = tape;
  const done = Promise.withResolvers<void>();
  const rows: Item[] = [];
  const width = spanOf(k, feed.params);
  const timeout = setTimeout(done.resolve, 30000);
  const abort = () => done.reject(Error("检查已中止，请重开网关并用 draft 核实结果"));
  o.signal.addEventListener("abort", abort);
  const live = src.version.manifest.gives[feed.output]!.live;
  const target = typeof live === "object" && live.every >= 15000 ? 1 : 3;
  let batches = 0;
  const sub = src.follow(feed, {
    up() {},
    down(why) {
      done.reject(Error(why));
    },
    bad(why) {
      try {
        rules([why], true);
      } catch (e) {
        done.reject(e);
      }
    },
    items(items) {
      const time = o.now();
      // 定时拉取会包含前几根，只核对最新的时点；其余字段已由 source 逐条检查。
      const batch = live === "socket" ? items : [items.reduce((a, b) => a.at > b.at ? a : b)];
      for (const item of batch) {
        rows.push(item);
        if (item.final !== false && item.known > time) {
          done.reject(Error(`at=${item.at} 尚未走完，请标 final:false`));
        }
        // 沙箱返回时可能已经跨过周期，以收包时刻核对。
        if (
          width && !packets.some((p) => item.at === edge(feed, p.now, width) - (item.final === false ? 0 : width)) &&
          item.at !== edge(feed, time, width) - (item.final === false ? 0 : width)
        ) {
          done.reject(Error(`at=${item.at} 与当前周期不符，请用这一根的起点，不要用收到时间`));
        }
        if (!width && (time - item.at > k.staleMs || item.at > time)) {
          done.reject(Error(`实时 at=${item.at}，现在 ${time}，请检查时间单位和延迟`));
        }
      }
      if (++batches >= target) done.resolve();
    },
  });
  try {
    await done.promise;
    if (!rows.length && tape.seen && !k.rare) throw Error("收到消息却没有数据，请检查 read 的 output 和 params");
    return rows;
  } catch (e) {
    throw Error(`${e}。原文 ${packets.at(-1)?.text.slice(0, 300) ?? "无"}，读出 ${show(rows.at(-1)) ?? "无"}`);
  } finally {
    sub.stop();
    clearTimeout(timeout);
    o.signal.removeEventListener("abort", abort);
  }
}

function belongs(row: unknown, output: string) {
  return record(row) && row.output === output;
}

async function replay(box: Box, packets: Packet[], output: string) {
  const lines = [output + ":1", output + ":2"];
  try {
    for (const p of packets) {
      const [a,b] = await Promise.all(lines.map(async line => {
        const [rows] = await box.read({ line, epoch: p.epoch, texts: [p.text], now: p.now });
        // 一条原文可能给多样数据，别让另一项的不稳定算到这项头上。
        return Array.isArray(rows) ? rows.filter(x => belongs(x, output)) : rows;
      }));
      if (!isDeepStrictEqual(a, b)) {
        throw Error(`请让 read 只使用消息和 mem。原文 ${p.text.slice(0, 300)}，两次读出 ${show(a)} 和 ${show(b)}`);
      }
    }
  } finally {
    for (const line of lines) box.forget(line);
  }
}

async function checkOutput(o: Options, src: Source, box: Box, output: string, tapes: Map<string, Tape>, checks: Check[]) {
  const { manifest, module: name } = src.version;
  const out = manifest.gives[output]!;
  const { now } = o;
  let what = output + " 设置";
  const pass = (say: string, ok: true | null = true) => checks.push({ what, ok, say });
  try {
    o.signal.throwIfAborted();
    const feed = { module: name, output, params: cleanParams(out.params, out.try!) };
    const k = kind(out.kind)!;
    const width = spanOf(k, feed.params);
    const time = now();
    const end = width ? edge(feed, time, width) : time;
    if (manifest.needs) {
      what = output + " 试算";
      const data = inputs(manifest, time);
      const rows = await src.calc(feed, data);
      if (!rows.length) throw Error("600 条输入没有算出数据，请检查 calc 和预热条数");
      volumeCheck(k, rows);
      pass(`算出 ${rows.length} 条`);
      what = output + " 稳不稳";
      compare(rows, await src.calc(feed, data), k);
      pass("两次试算一致");
      what = output + " 是否偷看未来";
      for (const index of [319, 546]) {
        const t = Object.values(data)[0]![index]!.known;
        const prefix = Object.fromEntries(Object.entries(data).map(([key, xs]) => [key, xs.filter(x => x.known <= t)]));
        const partial = await src.calc(feed, prefix);
        const byId = new Map(partial.map(x => [identity(k, x), x.v]));
        for (const row of rows) {
          if (row.known > t) continue;
          const id = identity(k, row);
          const value = byId.get(id);
          if (!isDeepStrictEqual(row.v, value)) {
            throw Error(`at=${id} 整段算得 ${show(row.v)}，只看到 T=${t} 时${show(value) ?? "没有这条"}，请只用这一根和更早的数据，把值放在算出它的那一根`);
          }
        }
      }
      pass("两次截短后已知的值一致");
      return;
    }
    if (out.past !== false) {
      const span: Span = [end - (width ? 600 * width : Math.max(600000, k.staleMs)), time + 1];
      what = output + " 给得全";
      const { rows, bad, say, recent } = await history(src, feed, span, time, width);
      if (bad.length) {
        what = output + " 合规矩";
        rules(bad, false, rows.length);
      }
      pass(say);
      what = output + " 合规矩";
      volumeCheck(k, rows);
      const ids = new Set<string>();
      for (const [i, x] of rows.entries()) {
        if (width && x.at >= end) throw Error(`第 ${i + 1} 条 at=${x.at} 尚未走完，请标 final:false`);
        const id = identity(k, x);
        if (ids.has(id)) throw Error(`第 ${i + 1} 条 ${id} 重复，请核对翻页边界`);
        ids.add(id);
      }
      pass("字段、时间和身份符合规矩");
      what = output + " 新不新";
      const latest = rows.reduce((v, x) => Math.max(v, x.at), -Infinity);
      if (!rows.length && k.rare) {
        pass("近期没有记录，没查到新鲜度", null);
      } else if (width && latest < end - width) {
        pass("最近一根缺失，已单独询问或仍在收盘后 2 分钟内，无法判断新鲜度", null);
      } else {
        if (end - latest - (width ?? 0) > k.staleMs) {
          throw Error(`最新 at=${rows.length ? latest : "无"}，现在 ${time}，请检查时间单位和取数范围`);
        }
        pass(`最新 at=${latest}，现在 ${time}`);
      }
      what = output + " 稳不稳";
      if (out.past === "recent") {
        pass("只能取最近一批，无法复查同一段", null);
      } else {
        const second = await src.past(feed, span);
        rules(second.bad);
        compare(rows, second.items.filter((x) => x.final !== false), k, recent);
        pass("同段走完的数据一致");
      }
    }
    if (!out.live) return;
    what = output + " 实时通不通";
    const tape: Tape = { packets: [], bytes: 0, seen: false };
    tapes.set(output, tape);
    const live = await sample(src, feed, k, tape, o);
    if (tape.bytes === Infinity) throw Error("录制超过 800 万字符或 1000 条，请缩小订阅范围");
    volumeCheck(k, live);
    await replay(box, tape.packets, output);
    if (live.length) pass(`收到 ${live.length} 条实时数据`);
    else pass("30 秒内没有收到行情，没查到", null);
    if (width && out.past !== false && out.past !== "recent") {
      what = output + " 前后对不对得上";
      const final = live.find((x) => x.final !== false);
      if (!final) pass("样本里没有走完的，上线后首次收盘再核对", null);
      else if (await match(src, feed, final, width, now())) pass("实时收盘和历史一致");
      else pass("收盘后 2 分钟内历史暂缺，等下次收盘再核对", null);
    }
  } catch (e) {
    checks.push({ what, ok: false, say: String(e).replace(/^(Error: )+/, "").slice(0, 2500) });
  } finally {
    tapes.delete(output);
  }
}

export async function check(o: Options, report: Report) {
  let what = "清单";
  let box: Box | undefined;
  let src: Source | undefined;
  const pass = (say: string, ok: true | null = true) => report.checks.push({ what, ok, say });
  const close = () => {
    void box?.close();
    void src?.close();
  };
  o.signal.addEventListener("abort", close);
  try {
    const { name, manifest, allowed, code, net, now } = o;
    validate(name, manifest, allowed);
    pass("清单和许可齐全");
    what = "装得上";
    if (typeof code !== "string" || !code.trim()) throw Error("code 请填模块函数体");
    const host = import.meta.dir + "/../box/host.ts";
    const built = Bun.main.startsWith("/$bunfs/");
    box = await openBox({ exec: [process.execPath, built ? "module" : host], reads: built ? [] : [host] });
    o.signal.throwIfAborted();
    const required = JSON.stringify(functions(manifest));
    await box.load(`const m = await (async () => {${code}
})();
for (const k of ${required}) {
  if (typeof m?.[k] !== "function") throw Error("请返回函数 " + k);
}
return m;`);
    pass("需要的函数都已返回");
    const tapes = new Map<string, Tape>();
    const checkNet: Net = {
      ...net,
      join(gate, say, on) {
        const joined = net.join(gate, say, on);
        return { ...joined, leave: () => joined.leave(true) };
      },
    };
    src = openSource({
      version: { module: name, n: report.n, manifest, code }, net: checkNet, allowed, now,
      inspect(output, batch, groups) {
        const tape = tapes.get(output);
        if (!tape) return;
        for (const [i, rows] of groups.entries()) {
          if (Array.isArray(rows) && rows.length && !rows.some(row => belongs(row, output))) continue;
          tape.seen = true;
          if (Array.isArray(rows) && !rows.length) continue;
          const text = batch.texts[i]!;
          tape.bytes += text.length;
          if (tape.bytes > 8e6 || tape.packets.length >= 1000) {
            tape.bytes = Infinity;
            break;
          }
          tape.packets.push({ epoch: batch.epoch, text, now: batch.now });
        }
      },
    });
    const names = Object.keys(manifest.gives);
    const results = names.map((): Check[] => []);
    let next = 0;
    async function worker(source: Source, replayBox: Box) {
      while (next < names.length && !o.signal.aborted) {
        const i = next++;
        await checkOutput(o, source, replayBox, names[i]!, tapes, results[i]!);
        // draft 在检查途中也按清单顺序显示。
        report.checks.splice(header, report.checks.length - header, ...results.flat());
      }
    }
    const header = report.checks.length;
    await Promise.all(Array.from({ length: Math.min(4, names.length) }, () => worker(src!, box!)));
    o.signal.throwIfAborted();
    report.ok = report.checks.every(c => c.ok !== false);
  } catch (e) {
    report.checks.push({ what, ok: false, say: String(e).replace(/^(Error: )+/, "").slice(0, 2500) });
  } finally {
    o.signal.removeEventListener("abort", close);
    await Promise.all([src?.close(), box?.close()]);
  }
}
