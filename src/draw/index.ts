import type { Scene, Layout, Context, Rect } from "./types";
import { prepare, layers } from "./layers";
import { font, width } from "./theme";
import { ticks, times, precision, format, stamp, compact, trim } from "./scale";
import { header, legend, marks, markColumns, dash } from "./overlay";
export { layers };
export { track } from "./track";
export { caption } from "./caption";
export { dark, light, type Theme } from "./theme";
export type { Scene, Layout, Context, Rect, Layer } from "./types";

export function draw(g: Context, s: Scene): Layout {
  const {
    view: { from, to },
    ratio: r,
    theme: c,
  } = s;
  if (!(to > from && r > 0 && s.w > 0 && s.h > 0) || ![from, to, r, s.w, s.h].every(Number.isFinite))
    throw Error("请给正数宽高和像素倍率，结束时间要晚于开始时间");
  for (const { layers } of s.panes) {
    if (layers.some((l) => l.unit !== layers[0]!.unit))
      throw Error("同一格单位不同，请先换算为相同单位或分成两格");
  }
  const w = s.w / r,
    h = s.h / r,
    pixel = 1 / r;
  const left = 16,
    axis = w - Math.min(100, w * 0.27);
  const right = Math.max(left + 1, axis - Math.min(38, w * 0.035));
  const top = 44,
    bottom = Math.max(top + 1, h - 31);
  const x = (t: number) => left + ((t - from) / (to - from)) * (right - left);
  const timeAt = (q: number) => from + ((q / r - left) / (right - left)) * (to - from);
  const plot = { x: left * r, y: top * r, w: (right - left) * r, h: (bottom - top) * r };
  const panes: Rect[] = [];
  const count = s.panes.length;
  const sub = Math.min((bottom - top) / Math.max(1, count), Math.max(102, (bottom - top) / (count + 2)));
  for (let i = 0; i < count; i++) {
    const end = bottom - sub * (count - 1 - i);
    const start = i ? end - sub : top;
    panes.push({ x: left, y: start, w: right - left, h: end - start });
  }
  const paneAt = (y: number) => {
    const i = panes.findIndex((p) => y / r >= p.y && y / r < p.y + p.h);
    return i < 0 ? null : i;
  };
  const cursor =
    s.cursor && s.cursor.x / r >= left && s.cursor.x / r < right && paneAt(s.cursor.y) !== null
      ? s.cursor
      : undefined;
  const hover = cursor
    ? Math.floor(timeAt(cursor.x) + Number.EPSILON * Math.max(1, Math.abs(to)) * 2)
    : undefined;
  const stale = s.state.tone === "stale" || s.state.tone === "off";
  const palette = stale ? { ...c, up: c.muted, down: c.muted, blue: c.muted, gold: c.muted } : c;
  g.save();
  try {
    g.scale(r, r);
    g.globalAlpha = 1;
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.lineJoin = "round";
    g.fillStyle = c.paper;
    g.fillRect(0, 0, w, h);
    header(g, s, w);
    g.fillStyle = c.grid;
    g.fillRect(0, bottom, w, pixel);
    g.fillRect(axis, top, pixel, bottom - top);
    g.textAlign = "center";
    g.font = font.axis;
    const prepared = s.panes.map((p) => p.layers.map((l) => prepare(l, s.view, x, pixel, hover)));
    const candles = prepared[0]?.find((d) => d.l.as === "candles");
    const hit = candles?.read;
    const cx = cursor ? (candles && hit ? candles.center(hit.at) : cursor.x / r) : 0;
    const tx = Math.max(68, Math.min(right - 68, cx));
    for (const { t, label } of times(from, to, right - left)) {
      const q = x(t);
      if (q < left + 25 || q > right - 30) continue;
      g.fillStyle = c.grid;
      for (const p of panes) g.fillRect(Math.round(q * r) / r, p.y + 29, pixel, p.h - 29);
      if (!cursor || Math.abs(q - tx) > 108) {
        g.fillStyle = c.muted;
        g.fillText(label, q, bottom + 15);
      }
    }
    if (s.pick) {
      const a = x(Math.max(from, s.pick[0])),
        b = x(Math.min(to, s.pick[1]));
      if (b > a) {
        g.fillStyle = c.blue;
        g.globalAlpha = 0.12;
        for (const p of panes) g.fillRect(a, p.y + 29, b - a, p.h - 29);
        g.globalAlpha = 0.6;
        for (const p of panes) for (const q of [a, b]) g.fillRect(q, p.y + 29, pixel, p.h - 29);
        g.globalAlpha = 1;
      }
    }
    for (const [i, p] of panes.entries()) {
      const series = prepared[i]!;
      const main = series.find((d) => d.l.as === "candles") ?? series[0];
      let lineNo = 0;
      const colors = series.map((d) =>
        d.l.as === "line" || d.l.as === "band" ? (lineNo++ % 2 ? palette.gold : palette.blue) : palette.ink,
      );
      g.fillStyle = c.grid;
      g.fillRect(0, p.y, w, pixel);
      g.textAlign = "center";
      g.font = font.axis;
      g.fillStyle = c.muted;
      g.fillText(main?.l.unit ?? "", (axis + w) / 2, p.y + 15, w - axis - 8);
      const start = p.y + 29,
        end = p.y + p.h;
      function hatch(a: number, b: number) {
        const l = x(a),
          u = x(b),
          height = end - start;
        if (u <= l) return;
        g.strokeStyle = c.muted;
        g.globalAlpha = 0.16;
        g.lineWidth = width.hair;
        g.beginPath();
        for (let z = l - height; z < u; z += 12) {
          const q = Math.max(l, z),
            t = Math.min(z + height, u);
          g.moveTo(q, end - (q - z));
          g.lineTo(t, end - (t - z));
        }
        g.stroke();
        g.globalAlpha = 1;
      }
      let t = from;
      for (const [a, b] of main?.covers ?? []) {
        hatch(t, a);
        t = b;
      }
      hatch(t, to);
      let lo = Math.min(...series.map((d) => d.lo)),
        hi = Math.max(...series.map((d) => d.hi));
      if (!main || lo === Infinity) {
        g.fillStyle = c.muted;
        g.fillText(main?.covers.length ? "暂无数据" : "尚未收取", left + p.w / 2, (start + end) / 2);
        continue;
      }
      // 极值先缩放再求差，避免两个有限端点相减溢出或刻度下溢。
      const magnitude = Math.max(Math.abs(lo), Math.abs(hi));
      const scale = magnitude > 1e290 || (magnitude > 0 && magnitude < 1e-290) ? magnitude : 1;
      lo /= scale;
      hi /= scale;
      if (lo === hi) {
        const pad = Math.abs(lo) * 0.005 || 1;
        lo -= pad;
        hi += pad;
      }
      const notes = s.marks.filter(m => (m.pane ?? 0) === i && m.at >= from && m.at < to);
      const rows = notes.length ? Math.ceil(notes.length / markColumns(p, notes.length)) : 0;
      const extra = rows ? Math.min(8 + 32 * rows, p.h / 2) : 0;
      const pad = Math.min(32, Math.max(12, p.h * 0.05));
      const y1 = end - pad,
        range = Math.max(1, y1 - start - pad - extra);
      const y = (v: number) => y1 - ((v / scale - lo) / (hi - lo)) * range;
      const { step, values, decimals } = ticks(lo, hi, range);
      const digits = Math.max(
        precision(Math.max(Math.abs(hi), Math.abs(lo))),
        1 - Math.floor(Math.log10(step)),
      );
      const fmt = (v: number) => (digits > 2 ? trim(format(v, digits)) : format(v, digits));
      const volume = main.l.as === "volume";
      const last = main.l.as === "candles" ? main.latest : undefined;
      const ly = last ? y(last.value) : -Infinity;
      const cy = cursor && paneAt(cursor.y) === i ? cursor.y / r : -Infinity;
      let tagY = cy >= start ? Math.min(end - 11, Math.max(start + 5, cy)) : -Infinity;
      if (Math.abs(tagY - ly) < 23) tagY = ly + (ly > (start + end) / 2 ? -23 : 23);
      const unitY = p.y + 15;
      for (const v of values) {
        const q = Math.round(y(v * scale) * r) / r;
        g.fillStyle = c.grid;
        g.fillRect(left, q, axis - left, pixel);
        if (Math.abs(q - ly) < 22 || Math.abs(q - tagY) < 22 || q - unitY < 20) continue;
        g.fillStyle = c.muted;
        g.fillText(volume ? compact(v * scale) : format(v * scale, decimals), (axis + w) / 2, q, w - axis - 8);
      }
      for (const d of [...series].sort((a, b) => Number(b.l.as === "band") - Number(a.l.as === "band"))) {
        if (!d.groups.length) continue;
        g.save();
        try {
          g.beginPath();
          for (const [a, b] of d.covers) g.rect(x(a), start, x(b) - x(a), Math.max(1, end - start));
          g.clip();
          const pen = {
            g,
            c: palette,
            color: colors[series.indexOf(d)]!,
            x: d.center,
            y,
            step: d.step,
            pixel,
          };
          for (const rows of d.groups) d.brush.paint(pen, rows);
        } finally {
          g.restore();
        }
      }
      function tag(q: number, text: string, color: string) {
        g.fillStyle = color;
        g.fillRect(axis, q - 11, w - axis, 22);
        g.fillStyle = c.paper;
        g.textAlign = "center";
        g.fillText(text, (axis + w) / 2, q, w - axis - 8);
      }
      if (last) {
        const color = last.value >= last.open! ? palette.up : palette.down;
        dash(g, color, left, ly, axis, ly);
        tag(ly, fmt(last.value), color);
      }
      if (cursor) {
        dash(g, c.muted, cx, start, cx, end);
        if (cy >= start) {
          dash(g, c.muted, left, cy, axis, cy);
          const v = (lo + ((y1 - cy) / range) * (hi - lo)) * scale;
          tag(tagY, volume ? compact(v) : fmt(v), c.ink);
        }
      }
      legend(g, { ...s, theme: palette }, p, series, colors, fmt);
      if (notes.length) marks(g, { ...s, marks: notes }, p, main, series, y);
    }
    if (hover !== undefined) {
      g.fillStyle = c.ink;
      g.fillRect(tx - 61, bottom + 2, 122, 27);
      g.textAlign = "center";
      g.fillStyle = c.paper;
      g.font = font.label;
      g.fillText(stamp(hit?.at ?? hover), tx, bottom + 15);
    }
  } finally {
    g.restore();
  }
  return { plot, paneAt, timeAt, xOf: (t) => x(t) * r };
}

export { book } from "./book";
export { table } from "./table";
export type { List } from "./list";
