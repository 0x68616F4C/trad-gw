export function ticks(lo: number, hi: number, h: number) {
  const raw = (hi - lo) / Math.max(1, h / (h < 120 ? 26 : 42));
  const base = 10 ** Math.floor(Math.log10(raw));
  const factor = [1, 2, 2.5, 5].find((n) => n * base >= raw) ?? 10;
  const step = factor * base;
  const decimals = Math.max(0, (factor === 2.5 ? 1 : factor === 10 ? -1 : 0) - Math.floor(Math.log10(raw)));
  const values: number[] = [];
  const first = Math.ceil(lo / step - 1e-8);
  for (let i = 0; i <= h / 26 + 1; i++) {
    const v = (first + i) * step;
    if (v > hi + step * 1e-8) break;
    values.push(v);
  }
  return { step, values, decimals };
}
export function format(value: number, digits: number) {
  const [int, frac] = value.toFixed(Math.min(20, Math.max(0, digits))).split(".");
  return int!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}
export function trim(s: string) {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}
export function compact(v: number) {
  if (Math.abs(v) >= 1e8) return trim(format(v / 1e8, 2)) + "亿";
  if (Math.abs(v) >= 1e4) return trim(format(v / 1e4, 2)) + "万";
  return trim(format(v, Math.max(2, precision(v))));
}
export const precision = (v: number) => Math.max(0, 5 - Math.floor(Math.log10(Math.abs(v) || 1)));
const two = (v: number) => String(v).padStart(2, "0");
export function stamp(t: number) {
  const d = new Date(t);
  return two(d.getMonth() + 1) + "/" + two(d.getDate()) + " " + two(d.getHours()) + ":" + two(d.getMinutes());
}
export function times(from: number, to: number, w: number) {
  const raw = ((to - from) * 100) / w;
  const step =
    [
      1,
      2,
      5,
      10,
      20,
      50,
      100,
      200,
      500,
      1000,
      2000,
      5000,
      10000,
      15000,
      30000,
      ...[
        1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1440, 2880, 7200, 10080, 20160, 43200, 86400,
        129600, 259200, 525600,
      ].map((m) => m * 60000),
    ].find((n) => n >= raw) ?? Math.ceil(raw / 31536e6) * 31536e6;
  const offset = new Date(from).getTimezoneOffset() * 60000;
  const out = [];
  for (let t = Math.ceil((from - offset) / step) * step + offset; t < to; t += step) {
    const d = new Date(t),
      s = stamp(t);
    const label =
      step < 60000
        ? s.slice(6) +
          ":" +
          two(d.getSeconds()) +
          (step < 1000 ? "." + String(d.getMilliseconds()).padStart(3, "0") : "")
        : step >= 31536e6
          ? String(d.getFullYear())
          : step >= 864e5 || s.endsWith("00:00")
            ? s.slice(0, 5)
            : s.slice(6);
    out.push({ t, label });
  }
  return out;
}
