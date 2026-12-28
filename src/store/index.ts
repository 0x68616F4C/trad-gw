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
    if (!readonly) db.exec(schema);
    return {
      ...facts(db,now), ...modules(db,now), ...notes(db,now),
      close() { db.close(); },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
