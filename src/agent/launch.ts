import { positionEnv } from "../desk";
import { review } from "./prompts";

export type AI = "claude" | "codex";
export async function status(ai: AI, path = process.env.PATH) {
  const exe = Bun.which(ai, { PATH: path });
  if (!exe) return "missing";
  try {
    const args = ai === "claude" ? ["auth", "status", "--json"] : ["login", "status"];
    const p = Bun.spawn([exe, ...args], { env:{...process.env,PATH:path}, stdin:"ignore", stdout:"pipe", stderr:"pipe", timeout:5000 });
    const [code, out, err] = await Promise.all([p.exited, p.stdout.text(), p.stderr.text()]);
    if (ai === "claude") {
      const info: unknown = JSON.parse(out);
      if (info && typeof info === "object" && "loggedIn" in info) {
        if (info.loggedIn === false) return "login";
        if (info.loggedIn === true && code === 0) return "ready";
      }
    } else {
      if (/not logged in/i.test(err + out)) return "login";
      if (!code && /logged in/i.test(err + out)) return "ready";
    }
  } catch { /* 客户端版本或输出格式可能变了。 */ }
  return "unknown";
}

// 用户在图上选中一段后按回车，送给 AI 的话。
export const ask = (block: string, pick: object) =>
  "请分析块 "+block+" 里选中的这段行情，先用 query 核对数据和缺口，再用 mark 把结论标在图上，最后回答。"+JSON.stringify(pick);

type Options = { exec: string[]; read?: boolean; env?: string[] };
export function launch(ai: AI, prompt: string, {exec, read, env = positionEnv}: Options): string[] {
  const [command, ...args] = exec;
  if (!command) throw Error("请指定网关程序路径");
  args.push("mcp");
  if (read) args.push("--read");
  // 两个客户端都有自己的命令前缀，即使不用 shell 也要隔开。
  const message = read ? review + "\n" + prompt : /^\s*[-!/]/.test(prompt) ? "用户的问题：\n" + prompt : prompt;
  if (ai === "claude") {
    const config = {mcpServers:{gateway:{command,args}}};
    return [ai,"--mcp-config",JSON.stringify(config),"--allowedTools","mcp__gateway","--",message];
  }
  const settings = {command,args,env_vars:["GW_HOME",...env],default_tools_approval_mode:"approve"};
  return [ai,...Object.entries(settings).flatMap(([k,v])=>["-c","mcp_servers.gateway."+k+"="+JSON.stringify(v)]),"--",message];
}
