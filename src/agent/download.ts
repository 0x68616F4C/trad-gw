import { closeSync, mkdirSync, openSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { feedKey } from "../base";
import type { Feed, Item, Output, Span } from "../base";
import { gatewayHome, type Result, type State } from "../door";
import { kind, checkItem, units, fieldUnits } from "../kinds";
import type { Context } from "./tools";
import { collection, limit, local, quote, status } from "./words";

function cell(x: unknown) {
  if (typeof x === "number") return String(x);
  const s = x === undefined ? "" : typeof x === "string" ? x : JSON.stringify(x);
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

// 页尾的缺口可能延续到下一页，只在见到下一段覆盖时才结算。
function coverage(start: number, advice: string) {
  const holes: string[] = [];
  let count = 0, cursor = start;
  function gap(end: number) {
    if (end <= cursor) return;
    if (++count <= 3) holes.push(local(cursor) + " 至 " + local(end));
  }
  return {
    add(covers: Span[], from: number, end: number) {
      let prior = -Infinity;
      for (const [a,b] of covers) {
        if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < prior || b <= a)
          throw Error("收集范围异常" + advice);
        prior = b;
        if (a >= end || b <= from) continue;
        gap(Math.max(a, from));
        cursor = Math.min(b, end);
      }
    },
    finish(end: number) {
      gap(end);
      return count ? "未收过 " + holes.join("、") + (count > 3 ? " 等 " + count + " 段" : "") : "";
    }
  };
}

function ordered(prev: Item, item: Item) {
  if (prev.at !== item.at) return prev.at < item.at;
  return Buffer.compare(Buffer.from(prev.id ?? ""), Buffer.from(item.id ?? "")) < 0;
}

function versions(found: Result<"find">, feed: Feed): string {
  const n = found.modules.find(m => m.name === feed.module)?.n;
  return [n ?? "-", ...Object.values(feed.from ?? {}).map(f => versions(found, f))].join(",");
}

export async function download(ctx: Context, feed: Feed, out: Output, found: Result<"find">, [start,to]: Span,
  csv: boolean, collecting: boolean, signal: AbortSignal, started: number) {
  const k = kind(out.kind);
  if (!k) throw Error("种类不认识，请用 find 核对产出");
  const u = units(feed,name=>found.modules.find(m=>m.name===name)?.manifest);
  const measures = fieldUnits(k,u);
  const fields = Object.keys(k.fields);
  const columns = ["at","known","final", ...(k.identity.includes("id") ? ["id"] : []), ...fields].join(",");
  const advice = "，请重查。反复失败请用 draft 检查模块 " + feed.module + " 的 " + feed.output;
  const covered = coverage(start, advice);
  let first: number | undefined, last: Item | undefined, state: State | undefined;
  let count = 0, from = start, paged = false;
  let buf = columns + "\r\n", path = "", fd: number | undefined;

  function flush() {
    try {
      if (fd === undefined) {
        const dir = join(gatewayHome(ctx.home), "tmp");
        mkdirSync(dir, {recursive:true, mode:0o700});
        path = join(dir, crypto.randomUUID() + ".csv");
        fd = openSync(path, "wx", 0o600);
      }
      const bytes = Buffer.from(buf);
      for (let pos = 0; pos < bytes.length;) {
        const n = writeSync(fd, bytes, pos, bytes.length - pos);
        if (!n) throw Error("未写入");
        pos += n;
      }
      buf = "";
    } catch {
      throw Error("CSV 保存失败，请检查 GW_HOME/tmp 权限和磁盘空间");
    }
  }

  // 只唤醒正在等的那一页。迟到的内核回复不能再碰已经交出去的文件。
  type Page = Result<"query">;
  let wake: (() => void) | undefined;
  const deadline = started + 35000;
  const timer = (ctx.delay ?? setTimeout)(() => wake?.(), Math.max(0, deadline - performance.now()));
  function fetchPage() {
    const page = Promise.withResolvers<Page | null>();
    wake = () => page.resolve(null);
    ctx.ask({do:"query", feed, from, to}).then(page.resolve, page.reject);
    return page.promise;
  }

  try {
    while (from < to && performance.now() < deadline) {
      signal.throwIfAborted();
      const page = await fetchPage();
      wake = undefined;
      // 无周期的第一笔可能晚于发问，收到首页就固定本次下载的右端。
      if (to === Number.MAX_SAFE_INTEGER) to = Date.now() + 1;
      if (page === null) break;
      const {items, covers, asOf, next} = page;
      if (next !== null && (!Number.isSafeInteger(next) || next <= from || next >= to))
        throw Error("下一页起点异常，请检查内核版本后重查");
      if (next !== null) paged = true;
      const end = next ?? to;
      if (asOf !== (items.at(-1)?.at ?? null)) throw Error("最新时间与数据不符" + advice);
      if (!state || items.length || page.state.is !== "live") state = page.state;
      covered.add(covers, from, end);

      for (const x of items) {
        const why = checkItem(k, feed.params, x);
        if (why) throw Error("收到异常数据，请用 draft 检查模块：" + why);
        if (x.at < from || x.at >= end || (last && !ordered(last, x)))
          throw Error("数据重复、乱序或超出区间，请重查并用 draft 核对模块");
        first ??= x.at;
        last = x;
        count++;
        buf += local(x.at) + "," + local(x.known) + "," + (x.final !== false);
        if (x.id !== undefined) buf += "," + cell(x.id);
        for (const f of fields) buf += "," + cell(x.v[f]);
        buf += "\r\n";
        if (buf.length >= 16384) flush();
        // 格式化时间产生大量短命字符串，等到页末回收时峰值已超过 30 MB。
        if (count % 1000 === 0) Bun.gc(true);
      }
      from = end;
      if (next !== null || csv || fd !== undefined) flush();
    }

    if (from === start && from < to) throw Error("查询超时，请缩短时段后重试");
    if (paged && versions(found, feed) !== versions(await ctx.ask({do:"find"}), feed))
      throw Error("下载期间模块换版，请重新查询整段数据");
    const info = state ? status(state, last?.at ?? null, feed, out, last?.known, collecting, to < Date.now() - 60000) : "";
    const more = from < to
      ? `到 ${local(from)} 为止，共 ${count} 条，后面的还没下载，请缩短时段，用 from=${local(from)} 再问一次接着来，to=${local(to)}`
      : "";
    const range = first !== undefined && last ? local(first) + " 至 " + local(last.at) : "";
    const head = [
      info, collection(out,found.feeds.some(x=>x.key===feedKey(feed)&&x.always)), covered.finish(from), more,
      k.fields.rate && k.fields.hours ? "跨来源比较时，用 guide(calc) 按各自实际间隔折成年化，再用 show 叠在同一格。" : "",
      [feed.module + "." + feed.output, JSON.stringify(feed.params)].filter(Boolean).join(" "),
      Object.entries(measures).filter(([,v])=>v).map(([k,v])=>k+"="+v).join(" "),
      last && quote(last, measures),
      more ? range : count + " 条" + (count > 1 ? "，" + range : ""),
    ].filter(Boolean).join("\n");
    if (!more && fd === undefined && head.length + buf.length + 1 <= limit) return head + "\n" + buf.trimEnd();
    if (fd === undefined) flush();
    return head + "\nCSV " + path + "\n列 " + columns;
  } catch (e) {
    if (fd !== undefined) unlinkSync(path);
    throw e;
  } finally {
    clearTimeout(timer);
    if (fd !== undefined) closeSync(fd);
  }
}
