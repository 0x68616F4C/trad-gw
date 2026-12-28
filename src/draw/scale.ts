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
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1e21 || (value !== 0 && Math.abs(value) < 1e-20)) return String(value);
  const fixed = value.toFixed(Math.min(20, Math.max(0, digits)));
  if (value !== 0 && Number(fixed) === 0) return String(value);
  const [int, frac] = fixed.split(".");
  return int!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (frac ? "." + frac : "");
}
export function trim(s: string) {
  return s.includes(".") && !s.includes("e") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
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
  if (step >= 864e5) {
    // 本地午夜之间不一定相隔 24 小时，月份和年份也没有固定毫秒数。
    const days = step / 864e5;
    const months = days >= 365 ? 12 * (days / 365) : days >= 30 ? days / 30 : 0;
    const d = new Date(from);
    d.setHours(0, 0, 0, 0);
    if (months) {
      const index = d.getFullYear() * 12 + d.getMonth();
      d.setMonth(d.getMonth() - index % months, 1);
    } else {
      const index = Math.round((+d - offset) / 864e5);
      d.setDate(d.getDate() - (index - (days % 7 ? 0 : 4)) % days);
    }
    while (+d < to) {
      if (+d >= from) out.push({ t: +d, label: months >= 12 ? String(d.getFullYear()) : stamp(+d).slice(0, 5) });
      if (months) d.setMonth(d.getMonth() + months);
      else d.setDate(d.getDate() + days);
    }
    return out;
  }
  for (let t = Math.ceil((from - offset) / step) * step + offset; t < to; t += step) {
    const d = new Date(t),
      s = stamp(t);
    const label =
      step < 60000
        ? s.slice(6) +
          ":" +
          two(d.getSeconds()) +
          (step < 1000 ? "." + String(d.getMilliseconds()).padStart(3, "0") : "")
        : s.endsWith("00:00") ? s.slice(0, 5) : s.slice(6);
    out.push({ t, label });
  }
  return out;
}
