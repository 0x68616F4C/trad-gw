export * from "./protocol";
export { lines, outbox } from "./wire";
export { connect, type Client } from "./client";

import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function gatewayHome(home = process.env.GW_HOME) {
  return resolve(home || join(homedir(),".gateway"));
}
export function gatewayArgv() {
  return Bun.main.startsWith("/$bunfs/") ? [process.execPath] : [process.execPath, resolve(import.meta.dir,"../app/main.ts")];
}
