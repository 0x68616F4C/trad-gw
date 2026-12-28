import type { Context, Scene, Rect } from "./types";
import type { Series } from "./layers";
import { font, width } from "./theme";
import { stamp } from "./scale";

export function dash(g: Context, color: string, x: number, y: number, u: number, v: number) {
  g.strokeStyle = color;
  g.lineWidth = width.hair;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(u, v);
  g.stroke();
  g.setLineDash([]);
}

export function header(g: Context, s: Pick<Scene, "theme" | "state" | "title">, w: number) {
  const { theme: c, state } = s;
  const tone = state.tone;
  g.font = font.label;
  const msg = state.text || { live: "实时", stale: "已停更", off: "已断开", filling: "补收中" }[tone];
  const measured = g.measureText(msg).width + 1;
  const warning = tone === "stale" || tone === "off";
  const alone = warning && measured + 62 + g.measureText(s.title).width > w;
  const size = Math.min(warning ? Math.max(1, w - 48) : w * 0.52, measured);
  g.fillStyle = tone === "live" && msg !== "历史" ? c.up : tone === "filling" || tone === "stale" ? c.gold : c.muted;
  g.beginPath();
  g.arc(w - size - 26, 22, 3.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = tone === "live" ? c.muted : c.ink;
  g.fillText(msg, w - size - 16, 22, size);
  if (alone) return;
  g.font = font.title;
  g.fillStyle = c.ink;
  g.fillText(s.title, 16, 22, Math.max(1, w - size - 62));
}

export function legend(
  g: Context,
  s: Scene,
  p: Rect,
  series: Series[],
  colors: string[],
  fmt: (v: number) => string,
) {
  const c = s.theme;
  g.font = font.label;
  g.textAlign = "left";
  let x = p.x;
  const y = p.y + 15;
  const namesOnly = series.length > 1 && p.w < 130 * series.length && series.every(d => d.l.as === "line");
  function put(t: string, color: string, gap = 8) {
    const w = g.measureText(t).width;
    if (x + w <= p.x + p.w) {
      g.fillStyle = color;
      g.fillText(t, x, y);
    }
    x += w + gap;
  }
  for (const [i, { l, measure, brush, read: r }] of series.entries()) {
    const color = colors[i]!;
    if (l.as === "candles" && r) {
      if (r.final === false) put("未收盘", c.gold);
      put(l.name, c.muted);
      if (p.w > 540) put(stamp(r.at), c.muted, 16);
      const fields = brush.read(r, fmt);
      const tint = r.value >= r.open! ? c.up : c.down;
      for (let j = p.w < 390 ? 6 : 0; j < 8; j += 2) {
        put(fields[j]!, c.muted, 4);
        put(fields[j + 1]!, tint, 12);
      }
      if (r.open) {
        const pct = (r.value / r.open - 1) * 100;
        put((pct > 0 ? "+" : "") + pct.toFixed(2) + "%", tint, 20);
      }
    } else {
      if (l.as === "line" || l.as === "band") {
        if (x + 20 + g.measureText(l.name).width > p.x + p.w) break;
        g.fillStyle = color;
        g.fillRect(x, y - 1, 14, 2);
        x += 20;
      }
      if (measure) put(measure, c.muted);
      if (!measure || (l.name !== "成交量" && l.name !== "成交额")) put(l.name, c.muted);
      if (namesOnly) continue;
      if (!r) put("—", c.muted);
      else for (const v of brush.read(r, fmt)) put(v, l.as === "line" || l.as === "band" ? color : c.ink);
      x += 12;
    }
  }
}

export function markColumns(p: Rect, count: number) {
  const rows = Math.max(1, Math.floor((p.h - 32) / 32));
  return Math.min(count, Math.max(1, Math.floor(p.w / 125), Math.ceil(count / rows)));
}

export function marks(g: Context, s: Scene, p: Rect, main: Series, series: Series[], y: (v: number) => number) {
  const { theme: c } = s;
  g.font = font.label;
  g.textAlign = "center";
  const boxes: { cx: number; cy: number; w: number; text: string; px: number; py: number }[] = [];
  for (const m of [...s.marks].sort((a, b) => a.at - b.at)) {
    const source = m.layer === undefined ? main : series[m.layer];
    if (!source) continue;
    const item = source.l.items.find((r) => r.at === m.at);
    if (!item || !source.covers.some(([a, b]) => a <= m.at && m.at < b)) continue;
    const px = source.center(m.at),
      py = y(source.brush.point(item, source.turnover).high) - 5;
    boxes.push({ cx: px, cy: p.y + 49, w: g.measureText(m.text).width + 20, text: m.text, px, py });
  }
  // 每行先按时间排开，再从右边界倒推，给落在同一根上的标记留出间距。
  const cols = markColumns(p, boxes.length);
  const gap = Math.min(10, p.w / (cols || 1) / 6);
  for (let i = 0; i < boxes.length; i += cols) {
    const row = boxes.slice(i, i + cols);
    let left = p.x;
    for (const b of row) {
      b.w = Math.min((p.w + gap) / row.length - gap, 240, b.w);
      b.cy += 32 * (i / cols);
      b.cx = Math.max(left + b.w / 2, b.px);
      left = b.cx + b.w / 2 + gap;
    }
    let right = p.x + p.w;
    for (const b of row.toReversed()) {
      b.cx = Math.min(b.cx, right - b.w / 2);
      right = b.cx - b.w / 2 - gap;
    }
    const shift = Math.min(right + gap - p.x, (row.at(-1)!.cx - row.at(-1)!.px) / 2);
    if (shift > 0) for (const b of row) b.cx -= shift;
  }
  g.lineWidth = width.hair;
  g.strokeStyle = g.fillStyle = c.blue;
  for (const b of boxes) {
    g.beginPath();
    g.moveTo(b.cx, b.cy);
    g.lineTo(b.px, b.cy + 37);
    g.lineTo(b.px, b.py);
    g.stroke();
    g.beginPath();
    g.arc(b.px, b.py, 3, 0, 2 * Math.PI);
    g.fill();
  }
  for (const b of boxes) {
    g.fillStyle = c.paper;
    g.fillRect(b.cx - b.w / 2, b.cy - 13, b.w, 26);
    g.beginPath();
    g.rect(b.cx - b.w / 2, b.cy - 13, b.w, 26);
    g.stroke();
    g.fillStyle = c.ink;
    g.fillText(b.text, b.cx, b.cy, Math.max(1, b.w - 12));
  }
}
