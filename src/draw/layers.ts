import { withUnit } from "./caption";
import { candles } from "./candles";
import { volume } from "./volume";
import { bars } from "./bars";
import { line } from "./line";
import { band } from "./band";
import { dots } from "./dots";
import type { Span } from "../base/types";
import type { Layer, Point, Scene } from "./types";

export const layers = { candles, volume, bars, line, band, dots };

export function prepare(
  l: Layer,
  { from, to }: Scene["view"],
  x: (t: number) => number,
  pixel: number,
  hover?: number,
) {
  const brush = layers[l.as];
  const items = l.items.some((r, i) => i > 0 && r.at < l.items[i - 1]!.at)
    ? [...l.items].sort((a, b) => a.at - b.at)
    : l.items;
  const covers: Span[] = [];
  for (const [a, b] of [...l.covers].sort((a, b) => a[0] - b[0])) {
    const left = Math.max(from, a),
      right = Math.min(to, b);
    if (left >= right) continue;
    const last = covers.at(-1);
    if (last && last[1] >= left) last[1] = Math.max(last[1], right);
    else covers.push([left, right]);
  }
  // 视窗裁掉了起点也可能还有半根。真正的覆盖缺口不能借用上一段的数据。
  const visible = (at: number, a: number) => at >= a || (a === from && l.period &&
    at + l.period > from && l.covers.some(([start, end]) => start <= at && end > from));
  // 不把两段覆盖之间的空白当成周期。孤立记录只占到该段末尾。
  let turnover = l.as === "volume" && covers.length > 0;
  let period = Infinity,
    single = Infinity,
    j = 0;
  for (const [a, b] of covers) {
    let prev: number | undefined;
    while (j < items.length && items[j]!.at < b) {
      const item = items[j++]!;
      const at = item.at;
      if (!visible(at, a)) continue;
      if (turnover && !Number.isFinite(item.v.turnover)) turnover = false;
      if (prev !== undefined && at > prev) period = Math.min(period, at - prev);
      if (prev === undefined) single = Math.min(single, b - at);
      prev = at;
    }
  }
  if (l.period) period = l.period;
  else if (!isFinite(period)) period = Math.min(to - from, single);
  const shift = l.as === "dots" ? 0 : period / 2;
  const ends = new Map<number, number>();
  const center = (t: number) => x(t + Math.min(shift, ((ends.get(t) ?? (l.period ? Infinity : to)) - t) / 2));
  const step = x(from + period) - x(from);
  const merge = step < pixel && (l.as === "candles" || l.as === "volume");
  const groups: Point[][] = [];
  let read: Point | undefined,
    latest: Point | undefined,
    i = 0;
  let lo = Infinity,
    hi = -Infinity;
  for (const [a, b] of covers) {
    const rows: Point[] = [];
    let col = -Infinity;
    while (i < items.length && items[i]!.at < b) {
      const item = items[i++]!;
      if (!visible(item.at, a)) continue;
      // 有的来源不给成交量，那一格就空着。
      if (l.as === "volume" && !turnover && item.v.volume === undefined) continue;
      if (item.at + period > b && b < to) ends.set(item.at, b);
      const r = brush.point(item, turnover);
      latest = r;
      if (hover === undefined || (hover >= a && hover >= item.at && hover < Math.min(b, item.at + period))) read = r;
      let p = r;
      if (merge) {
        const next = Math.floor(center(r.at) / pixel);
        if (next === col) {
          p = rows[rows.length - 1]!;
          p.low = Math.min(p.low, r.low);
          if (l.as === "volume") {
            p.value += r.value;
            p.high = p.value;
            p.end = r.end;
          } else {
            p.high = Math.max(p.high, r.high);
            p.value = r.value;
          }
        } else {
          col = next;
          rows.push({ ...r });
        }
      } else rows.push(r);
      lo = Math.min(lo, p.low);
      hi = Math.max(hi, p.high);
    }
    if (rows.length) groups.push(rows);
  }
  const measure = l.as === "volume"
    ? latest && turnover ? withUnit("成交额",l.units?.price) : withUnit("成交量",l.units?.amount)
    : undefined;
  return { l, measure, turnover, brush, groups, covers, lo, hi, read, latest, step, center };
}
export type Series = ReturnType<typeof prepare>;
