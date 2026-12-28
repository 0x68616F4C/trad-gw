import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { domainToASCII } from "node:url";
import { install, run } from "./helper";

type Ask = { module: string; title: string; hosts: string[]; why: string };
export type Approver = (ask: Ask) => Promise<"yes" | "no" | "cannot">;

const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim();

function domain(s: string) {
  if (s !== clean(s) || /[\s@%:/?#\\]/u.test(s)) throw Error("请只填写域名");
  const host = domainToASCII(s);
  if (host.length > 253 || !host.split(".").every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))
    throw Error("请检查域名的拼写和长度");
  return host;
}

export function prompt({ module, title, hosts, why }: Ask) {
  const name = clean(module);
  if (!/^[a-z0-9-]{1,60}$/.test(name) || !hosts.length) throw Error("请填写短模块名和要访问的网站");
  const lines = [`允许模块 ${name} 访问以下网站？`, ...hosts.slice(0, 5).map(domain)];
  if (hosts.length > 5) lines.push(`等 ${hosts.length} 个，每次最多 5 个，请分开申请`);
  const words = [clean(title), clean(why)].filter(Boolean).join(" · ").slice(0, 120);
  lines.push("AI 说：" + [...words].slice(0, 60).join(""));
  return lines.join("\n");
}

export const touchId: Approver = async ask => {
  let reason;
  try {
    reason = prompt(ask);
    if (ask.hosts.length > 5) {
      // 批准接口只能回 yes/no/cannot，拒绝原因留给调用进程，不能弹出可批准的窗口。
      console.error(reason.split("\n").slice(0, -1).join("\n"));
      return "no";
    }
    if (clean(ask.module) !== ask.module) return "no";
  } catch {
    return "no";
  }
  try {
    const path = install(resolve(process.env.GW_HOME || join(homedir(), ".gateway")));
    return await run([path], reason, 60_000);
  } catch {
    return "cannot";
  }
};
