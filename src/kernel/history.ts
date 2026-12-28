import { sourcePeriod, type Feed, type Item, type Span } from "../base/index";
import { identity, kind, spanOf, type Kind } from "../kinds/index";
import type { Source } from "./source";

export const pageSize = 5000;

// 游标只有毫秒，跨页的一组必须完整留给下一页。
export function pageEnd(items: Item[], left = pageSize) {
  const next = items[left]?.at;
  if (next === undefined) return null;
  if (left === pageSize && items[0]?.at === next) throw Error(`同一毫秒 ${next} 超过 5000 条，请先按时间聚合再查`);
  return next;
}

export function mergeItems(type: Kind, pending: Map<string, Item>, items: Item[]) {
  for (const item of items) {
    const key = identity(type, item);
    const old = pending.get(key);
    if (old && item.final === false && (old.final !== false || old.known > item.known)) continue;
    pending.set(key, item);
  }
}

export function order(a: Item, b: Item) {
  return a.at - b.at || Buffer.compare(Buffer.from(a.id ?? ""), Buffer.from(b.id ?? ""));
}

export function* runs(items: Item[], width: number) {
  let run: Span | undefined;
  for (const x of items.sort(order)) {
    const end = x.at + width;
    if (run && x.at <= run[1]) run[1] = Math.max(run[1], end);
    else {
      if (run) yield run;
      run = [x.at, end];
    }
  }
  if (run) yield run;
}

export function align(feed: Feed, time: number, width: number) {
  if (!width) return time;
  const offset = sourcePeriod(feed)?.endsWith("w") ? 4 * 86400000 : 0;
  return Math.floor((time - offset) / width) * width + offset;
}

// 按开盘时间取左闭右开区间，不把尚未收盘的一根列为缺口。
export function closedSpan(feed: Feed, [from, to]: Span, width: number, now: number): Span {
  if (!width) return [from, Math.min(now, to)];
  const ceil = (t: number) => align(feed, t + width - 1, width);
  return [ceil(from), Math.min(ceil(to), align(feed, now, width))];
}

function missing(items: Item[], [from, to]: Span, width: number) {
  const gaps: Span[] = [];
  for (const item of items) {
    if (item.final === false || item.at < from || item.at >= to) continue;
    if (item.at > from) gaps.push([from, item.at]);
    from = item.at + width;
  }
  if (from < to) gaps.push([from, to]);
  return gaps;
}

export async function events(src: Source, feed: Feed, [from, to]: Span) {
  const { items, bad } = await src.past(feed, [from, to]);
  const first = src.version.manifest.gives[feed.output]!.past === "recent"
    ? items.reduce((min, x) => x.final === false ? min : Math.min(min, x.at), to)
    : from;
  const cover: Span | undefined = bad.length || first === to ? undefined : [Math.max(from, first), to];
  return { items, bad, cover };
}

export async function confirmPast(src: Source, feed: Feed, span: Span, now: number) {
  const { items, bad } = await src.past(feed, span);
  const empty: Span[] = [];
  const out = src.version.manifest.gives[feed.output]!;
  const width = spanOf(kind(out.kind)!, feed.params);
  if (out.past === "recent" || !width || bad.length) return { items, bad, empty };

  const range = closedSpan(feed, span, width, now);
  const gaps = missing(items.sort(order), range, width);
  // 最近收盘的格子可能还没有结算。补到的数据照收，只有足够旧的空白才盖章。
  const limit = align(feed, now - 120000, width);
  for (const gap of gaps) {
    const retry = await src.past(feed, gap);
    for (const x of retry.items) items.push(x);
    for (const why of retry.bad) bad.push(why);
    if (retry.bad.length) continue;
    const older: Span = [gap[0], Math.min(gap[1], limit)];
    empty.push(...missing(retry.items.sort(order), older, width));
  }
  if (gaps.length) items.sort(order);
  return { items, bad, empty };
}

export function retryable(error: unknown) {
  const message = String(error);
  if (!message.includes("HTTP ")) return false;
  if (/HTTP (?:408|418|425|429|5\d\d)\b/.test(message)) return true;
  if (/HTTP \d{3}\b|清单|批准|许可|请使用|请填写|请删除|拒绝跳转|缩小查询范围/.test(message)) return false;
  // 沙箱转交的底层传输错误来自运行时，中文的请求校验错误不应反复发送。
  return /HTTP (?:请求超过|正文不是 JSON|[a-z][^，]*，请检查请求)/i.test(message);
}

// 来源只能按时间取。用上一段的密度估算下一段，越过边界的行不入库。
export async function fillEvents(
  src: Source, feed: Feed, gaps: Span[], cached: Item[],
  save: (items: Item[], span: Span, bad: string[]) => void, ended: () => boolean
) {
  let index = 0, left = pageSize, step = pageSize;
  for (const [lo, hi] of gaps) {
    while (index < cached.length && cached[index]!.at < lo) {
      if (!left) return cached[index]!.at;
      left--;
      index++;
    }
    let from = lo;
    while (from < hi) {
      const to = Math.min(hi, from + step);
      const { items, bad } = await src.past(feed, [from, to]);
      if (ended()) return null;
      // 缺口里也可能有坏批次留下的好行，合并后同一身份只计一次。
      const rows = items.filter((x) => x.final !== false);
      while (index < cached.length && cached[index]!.at < to) rows.push(cached[index++]!);
      rows.sort(order);
      const unique = rows.filter((x, i) => !i || order(x, rows[i - 1]!) !== 0);
      const next = pageEnd(unique, left);
      if (next !== from) save(next === null ? items : items.filter(x => x.at < next), [from, next ?? to], bad);
      if (next !== null) return next;
      left -= unique.length;
      const estimate = left * (to - from) / Math.max(1, unique.length);
      step = unique.length ? Math.max(1, Math.min(step * 8, Math.floor(estimate))) : step * 8;
      from = to;
    }
  }
  return null;
}

export function* chunks(gaps: Span[], width: number, earliest: () => number) {
  for (const [lo, hi] of gaps) {
    let start = lo;
    while ((start = Math.max(start, earliest())) < hi) {
      const end = width ? Math.min(start + width * 3000, hi) : hi;
      yield [start, end] as Span;
      start = end;
    }
  }
}
