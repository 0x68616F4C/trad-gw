import { createHash } from "node:crypto";

export type Run = { s: string; fg?: string; bg?: string; bold?: boolean; dim?: boolean; under?: boolean };
const chars = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, "");
export const base64 = (s: string) => Buffer.from(s).toString("base64");

function color(n: number, hex?: string) {
  if (!hex || !/^#[\da-f]{6}$/i.test(hex)) return "";
  const value = parseInt(hex.slice(1), 16);
  return `;${n};2;${value >> 16};${value >> 8 & 255};${value & 255}`;
}

export function line(row: number, runs: Run[], cols: number) {
  let out = `\x1b[${row};1H\x1b[0m\x1b[2K`, width = 0, cut = out.length;
  for (const run of runs) {
    out += "\x1b[0" + (run.bold ? ";1" : "") + (run.dim ? ";2" : "") + (run.under ? ";4" : "") +
      color(38, run.fg) + color(48, run.bg) + "m";
    for (const { segment } of chars.segment(clean(run.s))) {
      const w = Bun.stringWidth(segment);
      if (width < cols) cut = out.length;
      if (width + w > cols) return out.slice(0, cut) + "…\x1b[0m";
      out += segment;
      width += w;
    }
  }
  return out + "\x1b[0m";
}

export function resume(token: string, argv: string[]) {
  const cmd = argv[0];
  if (
    argv.length && (!cmd || cmd.startsWith("-") || (cmd.includes("/") && !cmd.startsWith("/")) ||
      argv.some((a) => clean(a) !== a))
  ) throw Error("请用命令名或绝对路径，参数不能有控制字符");
  const data = argv.length ? "argv=" + argv.map(base64).join(",") : "clear=1";
  const body = `pid=${process.pid}:time=${Math.floor(Date.now() / 1000)}:${data}`;
  const mac = createHash("sha256").update(body + ":" + token).digest("hex");
  return `\x1b]7577;${body}:mac=${mac}\x1b\\`;
}
