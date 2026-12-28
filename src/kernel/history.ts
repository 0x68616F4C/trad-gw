import type { Feed, Item, Span } from "../base/index";
import { kind, spanOf } from "../kinds/index";
import type { Source } from "./source";

export function order(a: Item, b: Item) {
  return a.at - b.at || Buffer.compare(Buffer.from(a.id ?? ""), Buffer.from(b.id ?? ""));
}

export function align(feed: Feed, time: number, width: number) {
  if (!width) return time;
  const offset = String(feed.params.period).endsWith("w") ? 4 * 86400000 : 0;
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

export async function confirmPast(src: Source, feed: Feed, span: Span, now: number) {
  const { items, bad } = await src.past(feed, span);
  const empty: Span[] = [];
  const out = src.version.manifest.gives[feed.output]!;
  const width = spanOf(kind(out.kind)!, feed.params);
  if (!width || bad.length) return { items, bad, empty };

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
