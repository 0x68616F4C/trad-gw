import { num, type Brush } from "./types";
import { compact } from "./scale";
export const volume: Brush = {
  name: "成交柱",
  about: "可见记录都有成交额时画成交额，否则画成交量",
  kinds: ["candle@1"],
  point(r, turnover) {
    const value = num(r, turnover ? "turnover" : "volume");
    return { at: r.at, low: 0, high: value, value, open: num(r, "open"), end: num(r, "close") };
  },
  paint({ g, c, x, y, step, pixel }, rows) {
    const w = Math.max(pixel, Math.round(Math.min(64, step * 0.74) / pixel) * pixel);
    g.globalAlpha = 0.65;
    for (const r of rows) {
      g.fillStyle = r.end! >= r.open! ? c.up : c.down;
      const left = (Math.floor(x(r.at) / pixel) - Math.floor(w / pixel / 2)) * pixel;
      g.fillRect(left, y(r.value), w, y(0) - y(r.value));
    }
    g.globalAlpha = 1;
  },
  read: (r) => [compact(r.value)],
};
