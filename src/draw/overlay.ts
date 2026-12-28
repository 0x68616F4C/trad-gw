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
  const size = Math.min(w * 0.52, g.measureText(msg).width + 1);
  g.fillStyle = tone === "live" && msg !== "历史" ? c.up : tone === "filling" || tone === "stale" ? c.gold : c.muted;
  g.beginPath();
  g.arc(w - size - 26, 22, 3.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = tone === "live" ? c.muted : c.ink;
  g.fillText(msg, w - size - 16, 22, size);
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
        if (x + 16 > p.x + p.w) break;
        g.fillStyle = color;
        g.fillRect(x, y - 1, 14, 2);
        x += 20;
      }
      if (measure) put(measure, c.muted);
      if (!measure || (l.name !== "成交量" && l.name !== "成交额")) put(l.name, c.muted);
      if (!r) put("—", c.muted);
      else for (const v of brush.read(r, fmt)) put(v, l.as === "line" || l.as === "band" ? color : c.ink);
      x += 12;
    }
  }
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
    const w = Math.min((p.w - 20) / Math.min(3, s.marks.length), 240, g.measureText(m.text).width + 20);
    let cx = Math.min(p.x + p.w - w / 2, Math.max(p.x + w / 2, px));
    let cy = p.y + 49;
    const prev = boxes.at(-1);
    if (prev) cx = Math.max(cx, prev.cx + (w + prev.w) / 2 + 10);
    boxes.push({ cx, cy, w, text: m.text, px, py });
  }
  // 相邻标记均分让出的空间，引线按时间顺序展开。
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i]!,
      next = boxes[i + 1];
    const limit = next ? next.cx - next.w / 2 - 10 : p.x + p.w;
    b.cx = Math.min(b.cx, limit - b.w / 2);
    if (b.cx < p.x + b.w / 2) {
      b.cx = p.x + b.w / 2;
      b.cy += 32;
    }
  }
  if (boxes.length) {
    const first = boxes[0]!,
      last = boxes.at(-1)!;
    const shift = Math.min(first.cx - p.x - first.w / 2, (last.cx - last.px) / 2);
    if (shift > 0) for (const b of boxes) b.cx -= shift;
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
