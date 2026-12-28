import type { Feed, Manifest, Output } from "../base/types";
import { kind, type Kind } from "./index";

export type Units = { coin: string; quote: string; unit: string };
export type Lookup = (name: string) => Manifest | undefined;

export function needsSymbol(out: Output) {
  return out.unit === "币" || Object.values(kind(out.kind)!.measures)
    .some(v => ["price", "amount", "pair", "quote", "coin"].includes(v));
}

function split(symbol: unknown, rules: Manifest["symbols"], path: string) {
  if (typeof symbol === "string") {
    for (const [pattern, quote] of Object.entries(rules ?? {})) {
      const [left = "", right = ""] = pattern.split("*");
      const end = symbol.length - right.length;
      if (end > left.length && symbol.startsWith(left) && symbol.endsWith(right)) {
        const coin = symbol.slice(left.length, end);
        if (!coin.trim()) break;
        return { coin, quote };
      }
    }
  }
  throw Error(`${path} 的品种 ${symbol} 未匹配，请在清单顶层 symbols 补一行 "品种格式":"计价"，用 * 代替币名，例如 "*-USDT":"USDT"、"*USDT":"USDT" 或 "*":"USDC"（按实际计价填写）`);
}

export function units(feed: Feed, lookup: Lookup): Units {
  const m = lookup(feed.module), out = m?.gives[feed.output];
  const path = feed.module + ".gives." + feed.output;
  if (!m || !out || !Object.hasOwn(m.gives, feed.output)) throw Error("请先用 find 核对 " + path);
  if (m.needs) {
    const inputs = Object.values(feed.from ?? {}).map(f => units(f, lookup));
    const same = (key: keyof Units) => inputs.every(u => u[key] === inputs[0]?.[key]) ? inputs[0]?.[key] ?? "" : "";
    const unit = out.unit ?? same("unit");
    if (!unit) throw Error(`${path} 输入单位不同或缺失（${inputs.map(u => u.unit).join("、")}），请写明结果 unit 或先换算`);
    return { unit, coin: same("coin"), quote: same("quote") };
  }
  const spec = out.params.symbol;
  const symbol = feed.params.symbol ?? (typeof spec === "object" && "default" in spec ? spec.default : undefined);
  const { coin, quote } = spec && (m.symbols || needsSymbol(out)) ? split(symbol, m.symbols, path) : { coin: "", quote: "" };
  const roles = Object.values(kind(out.kind)!.measures);
  const unit = out.unit === "币" ? coin : out.unit ?? (roles.includes("price") ? quote : "");
  if (!unit) throw Error(`请补 ${path}.unit，数量写“币”或“张”等实际单位，费率写明周期，价格可用 symbol 和 symbols 指定计价`);
  return { coin, quote, unit };
}

export function fieldUnits(k: Kind, { coin, quote, unit }: Units, topPrice = false): Record<string,string> {
  const labels: Record<string,string> = { coin, quote, unit, price: unit, amount: unit, pair: topPrice ? quote : `[${quote},${unit}]` };
  return Object.fromEntries(Object.entries(k.measures).map(([key, role]) => [key, labels[role] ?? role]));
}
