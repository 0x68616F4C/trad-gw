import { num, type Brush } from "./types";
export const candles: Brush = {
  name: "K 线",
  about: "显示开、高、低、收四价",
  kinds: ["candle@1"],
  point: (r) => ({
    at: r.at,
    final: r.final,
    open: num(r, "open"),
    low: num(r, "low"),
    high: num(r, "high"),
    value: num(r, "close"),
  }),
  paint({ g, c, x, y, step, pixel }, rows) {
    const w = Math.max(pixel, Math.round(Math.min(64, step * 0.74) / pixel) * pixel);
    for (const r of rows) {
      const cx = Math.floor(x(r.at) / pixel) * pixel;
      const a = y(r.open!),
        b = y(r.value),
        top = y(r.high);
      g.fillStyle = r.value >= r.open! ? c.up : c.down;
      g.fillRect(cx, top, pixel, Math.max(pixel, y(r.low) - top));
      if (w > pixel)
        g.fillRect(
          cx - Math.floor(w / pixel / 2) * pixel,
          Math.min(a, b),
          w,
          Math.max(pixel, Math.abs(a - b)),
        );
    }
  },
  read: (r, f) => ["开", f(r.open!), "高", f(r.high), "低", f(r.low), "收", f(r.value)],
};
