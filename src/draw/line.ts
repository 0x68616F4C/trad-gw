import { num, type Brush } from "./types";
import { width } from "./theme";
export const line: Brush = {
  name: "折线",
  about: "按时间连接连续的数值",
  kinds: ["value@1"],
  point(r) {
    const value = num(r, "value");
    return { at: r.at, value, low: value, high: value };
  },
  paint({ g, color, x, y }, rows) {
    g.strokeStyle = color;
    g.lineWidth = width.line;
    g.beginPath();
    for (const [i, r] of rows.entries()) g[i ? "lineTo" : "moveTo"](x(r.at), y(r.value));
    if (rows.length === 1) {
      g.fillStyle = color;
      g.arc(x(rows[0]!.at), y(rows[0]!.value), 2, 0, Math.PI * 2);
      g.fill();
    } else g.stroke();
  },
  read: (r, f) => [f(r.value)],
};
