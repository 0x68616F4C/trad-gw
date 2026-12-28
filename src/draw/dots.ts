import { num, type Brush } from "./types";
// 多头被平是被迫卖出，和卖出同色。
export const sides: Record<string, { name: string; tone: "up" | "down" }> = {
  buy: { name: "买入", tone: "up" },
  sell: { name: "卖出", tone: "down" },
  long: { name: "多头", tone: "down" },
  short: { name: "空头", tone: "up" },
};
export const dots: Brush = {
  name: "散点",
  about: "按价格标出成交或爆仓，大小代表数量",
  kinds: ["trade@1", "liquidation@1"],
  point(r) {
    const value = num(r, "price"),
      side = r.v.side;
    if (typeof side !== "string" || !Object.hasOwn(sides, side))
      throw Error("方向请用 long、short、buy 或 sell");
    return { at: r.at, value, low: value, high: value, size: num(r, "size"), side };
  },
  paint({ g, c, x, y }, rows) {
    g.globalAlpha = 0.62;
    for (const r of rows) {
      g.fillStyle = c[sides[r.side!]!.tone];
      g.beginPath();
      g.arc(x(r.at), y(r.value), Math.max(2, Math.min(16, Math.sqrt(r.size!) * 2)), 0, 2 * Math.PI);
      g.fill();
    }
    g.globalAlpha = 1;
  },
  read: (r, f) => [sides[r.side!]!.name, f(r.value), "×", String(r.size)],
};
