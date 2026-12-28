import { Database } from "bun:sqlite";
import { schema } from "./schema";
import { facts } from "./facts";
import { modules } from "./modules";
import { notes } from "./notes";

export type { Version } from "./modules";
export type { Idea } from "./notes";
export type Store = ReturnType<typeof openStore>;

export function openStore(file: string, clock: (() => number) | { readonly: true } = Date.now) {
  const readonly = typeof clock !== "function";
  const now = readonly ? Date.now : clock;
  const db = new Database(file, { readonly, create: !readonly, strict: true });
  try {
    db.run("PRAGMA busy_timeout=2000");
    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
    if (version > 4) throw Error(`数据库格式为 ${version}，当前只支持格式 4，请升级网关后再打开`);
    if (version > 0 && version < 4) throw Error(`数据库格式为 ${version}，当前只支持格式 4，请删掉重来`);
    if (!readonly) {
      db.exec(schema);
      if (!version) db.run("PRAGMA user_version=4");
    }
    return {
      ...facts(db, now, readonly),
      ...modules(db, now),
      ...notes(db, now),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
