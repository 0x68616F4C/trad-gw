import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { install, run } from "./helper";

export type Approver = (ask: {
  module: string; title: string; hosts: string[]; why: string;
}) => Promise<"yes" | "no" | "cannot">;

export const touchId: Approver = async ({ module, title, hosts, why }) => {
  try {
    const path = install(resolve(process.env.GW_HOME || join(homedir(), ".gateway")));
    const reason = `允许模块 ${module} 访问 ${hosts.join("、")}？\n${title}\n${why}`;
    return await run([path], reason, 60_000);
  } catch {
    return "cannot";
  }
};
