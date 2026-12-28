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
  type Part = { gap: number; w: number; color: string; text?: string; extra?: "date" | "band" | "line" | "ohl" | "change" | "close" };
  let parts: Part[] = [];
  // gap 是和前一项的间隔。
  function put(gap: number, text: string, color: string, extra?: Part["extra"]) {
    parts.push({ gap, text, color, extra, w: g.measureText(text).width });
  }
  for (const [i, { l, measure, brush, read: r }] of series.entries()) {
    const color = colors[i]!;
    if (l.as === "candles" && r) {
      if (r.final === false) put(20, "未收盘", c.gold);
      put(r.final === false ? 8 : 20, l.name, c.muted, series.length > 1 ? "close" : undefined);
      put(8, stamp(r.at), c.muted, "date");
      const fields = brush.read(r, fmt);
      const tint = r.value >= r.open! ? c.up : c.down;
      for (let j = 0; j < 8; j += 2) {
        const extra = j < 6 ? "ohl" : "close";
        put(12, fields[j]!, c.muted, extra);
        put(4, fields[j + 1]!, tint, extra);
      }
      if (r.open) {
        const pct = (r.value / r.open - 1) * 100;
        put(12, (pct > 0 ? "+" : "") + pct.toFixed(2) + "%", tint, "change");
      }
    } else {
      const extra = l.as === "line" || l.as === "band" ? l.as : undefined;
      const names = [measure, measure && (l.name === "成交量" || l.name === "成交额") ? undefined : l.name].filter((t) => t !== undefined);
      if (extra) parts.push({ gap: 20, w: 14, color });
      for (const [j, name] of names.entries()) put(j ? 8 : extra ? 6 : 20, name, c.muted);
      if (!r) put(8, "—", c.muted, extra);
      else for (const v of brush.read(r, fmt)) put(8, v, extra ? color : c.ink, extra);
    }
  }
  // 放不下就按次要到重要依次省掉，指标的名字留到最后。收盘价在右边的价签上也有。
  const size = (list: Part[]) => list.reduce((sum, q) => sum + q.gap + q.w, -(list[0]?.gap ?? 0));
  for (const extra of ["date", "band", "line", "ohl", "change", "close"]) {
    if (size(parts) <= p.w) break;
    parts = parts.filter((q) => q.extra !== extra);
  }
  const y = p.y + 15;
  let x = p.x - (parts[0]?.gap ?? 0);
  for (const [i, q] of parts.entries()) {
    x += q.gap;
    // 色条和它后面的名字一起留、一起省。
    if (x + (q.text === undefined ? size(parts.slice(i, i + 2)) : q.w) > p.x + p.w) break;
    g.fillStyle = q.color;
    if (q.text === undefined) g.fillRect(x, y - 1, q.w, 2);
    else g.fillText(q.text, x, y);
    x += q.w;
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
