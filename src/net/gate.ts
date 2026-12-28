import { isIP } from "node:net";
import type { Manifest } from "../base/types.ts";

export type Gate = { module: string; goes: NonNullable<Manifest["goes"]>; allowed: ReadonlySet<string> };
export type Options = { dial?: (host: string) => string | null; now?: () => number };

export function check(gate: Gate, raw: string, socket: boolean) {
  const scheme = socket ? "wss:" : "https:";
  if (typeof raw !== "string" || !URL.canParse(raw) || /[\x00-\x20\\#]/.test(raw))
    throw Error("请填写完整网址，去掉空白、反斜线和片段");
  const url = new URL(raw);
  const host = url.hostname;
  const authority = raw.split("/",3)[2];
  if (url.protocol !== scheme || url.port || !raw.toLowerCase().startsWith(scheme + "//") ||
      url.username || url.password || !authority || authority.includes("@"))
    throw Error(`请使用不带账号密码的 ${scheme}// 地址，端口只能是 443`);
  if (!host.includes(".") || isIP(host) || host.startsWith("[") || host.endsWith(".") || host.endsWith(".localhost"))
    throw Error("请使用完整域名，不能用 IP、localhost 或末尾的点");
  if (!socket && /%(?:2f|5c)/i.test(url.pathname))
    throw Error("请直接使用路径分隔符，不要编码斜线或反斜线");
  const path = host + url.pathname;
  const listed = socket ? gate.goes.socket.includes(host) : gate.goes.http.some(rule =>
    rule.endsWith("*") && rule.includes("/") ? path.startsWith(rule.slice(0,-1)) : path === rule);
  if (!listed) throw Error(`请先在 ${gate.module} 的清单中声明 ${socket ? host : path}`);
  if (!gate.allowed.has(host)) throw Error(`请先批准 ${gate.module} 访问 ${host}`);
  return url;
}

export function target(url: URL, dial: Options["dial"]) {
  const local = dial?.(url.hostname);
  if (!local) return url.href;
  const origin = new URL(local.includes("://") ? local : "http://" + local);
  if (url.protocol === "wss:") origin.protocol = "ws:";
  origin.pathname = url.pathname;
  origin.search = url.search;
  return origin.href;
}

/** 取数时模块名后面带版本号，如 okx@3。许可是给模块的，不分版本。 */
export const owner = (module: string) => module.split("@")[0]!;
