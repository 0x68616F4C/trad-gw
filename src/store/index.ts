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
    if (version > 3) throw Error(`数据库格式为 ${version}，当前只支持格式 3，请升级网关后再打开`);
    if (version === 1 || version === 2) throw Error(`数据库格式为 ${version}，当前只支持格式 3，请删掉重来`);
    if (!readonly) {
      db.exec(schema);
      if (!version) db.run("PRAGMA user_version=3");
    }
    return {
      ...facts(db, now),
      ...modules(db, now),
      ...notes(db, now),
      close() {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
