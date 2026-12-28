import { num, type Brush } from "./types";
import { width } from "./theme";
export const band: Brush = {
  name: "区间带",
  about: "画出上轨 upper、中线 mid 和下轨 lower",
  kinds: ["band@1"],
  point: (r) => ({ at: r.at, low: num(r, "lower"), value: num(r, "mid"), high: num(r, "upper") }),
  paint({ g, color, x, y, step }, rows) {
    function path(key: "high" | "low" | "value") {
      g.beginPath();
      for (const [i, r] of rows.entries()) g[i ? "lineTo" : "moveTo"](x(r.at), y(r[key]));
      if (rows.length === 1) g.lineTo(x(rows[0]!.at) + Math.min(5, step / 2), y(rows[0]![key]));
    }
    g.fillStyle = g.strokeStyle = color;
    path("high");
    for (let i = rows.length - 1; i >= 0; i--) g.lineTo(x(rows[i]!.at), y(rows[i]!.low));
    g.globalAlpha = 0.075;
    g.fill();
    for (const k of ["high", "low", "value"] as const) {
      g.lineWidth = k === "value" ? width.mid : width.hair;
      g.globalAlpha = k === "value" ? 0.9 : 0.55;
      path(k);
      g.stroke();
    }
    g.globalAlpha = 1;
  },
  read: (r, f) => [f(r.high), f(r.value), f(r.low)],
};
