import { num, type Brush } from "./types";
export const dots: Brush = {
  name: "散点",
  about: "按价格标出成交或爆仓，大小代表数量",
  kinds: ["trade@1", "liquidation@1"],
  point(r) {
    const value = num(r, "price"),
      side = r.v.side;
    if (typeof side !== "string" || !["long", "short", "buy", "sell"].includes(side))
      throw Error("方向请用 long、short、buy 或 sell");
    return { at: r.at, value, low: value, high: value, size: num(r, "size"), side };
  },
  paint({ g, c, x, y }, rows) {
    g.globalAlpha = 0.62;
    for (const r of rows) {
      g.fillStyle = r.side === "long" || r.side === "sell" ? c.down : c.up;
      g.beginPath();
      g.arc(x(r.at), y(r.value), Math.max(2, Math.min(16, Math.sqrt(r.size!) * 2)), 0, 2 * Math.PI);
      g.fill();
    }
    g.globalAlpha = 1;
  },
  read: (r, f) => [r.side!, f(r.value), "×", String(r.size)],
};
