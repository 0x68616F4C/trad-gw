import { num, type Brush } from "./types";
export const bars: Brush = {
  name: "柱状图",
  about: "从零轴画出数值的正负和大小",
  kinds: ["value@1", "funding@1"],
  point(r) {
    const value = "rate" in r.v ? num(r, "rate") * 100 : num(r, "value");
    const hours = typeof r.v.hours === "number" ? r.v.hours : undefined;
    return { at: r.at, value, hours, low: Math.min(0, value), high: Math.max(0, value) };
  },
  paint({ g, c, x, y, step, pixel }, rows) {
    const w = Math.max(pixel, Math.min(24, step * 0.7));
    for (const r of rows) {
      g.fillStyle = r.value >= 0 ? c.up : c.down;
      g.fillRect(x(r.at) - w / 2, y(0), w, y(r.value) - y(0));
    }
  },
  read: (r, f) => r.hours ? [`每 ${r.hours} 小时一次`, f(r.value)] : [f(r.value)],
};
