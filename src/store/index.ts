import { statfsSync } from "node:fs";
import { Database } from "bun:sqlite";
import { format, schema } from "./schema";
import { facts } from "./facts";
import { modules } from "./modules";
import { notes } from "./notes";

export type { Version } from "./modules";
export type Store = ReturnType<typeof openStore>;

export function openStore(file: string, clock: (() => number) | { readonly: true } = Date.now) {
  const readonly = typeof clock !== "function";
  const now = readonly ? Date.now : clock;
  const db = new Database(file, { readonly, create: !readonly, strict: true });
  try {
    db.run("PRAGMA busy_timeout=2000");
    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!.user_version;
    if (version > format) throw Error(`数据库格式为 ${version}，当前只支持格式 ${format}，请升级网关后再打开`);
    if (version > 0 && version < format) throw Error(`数据库格式为 ${version}，当前只支持格式 ${format}，请先备份，再换一个空目录启动网关`);
    if (!readonly) {
      // Bun 的 exec 只报最后一条的错，建表要逐条执行。
      for (const sql of schema.split(";\n")) if (sql.trim()) db.run(sql);
      if (!version) db.run(`PRAGMA user_version=${format}`);
    }
    const data = facts(db, now, readonly);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const day = 86400000;
    function prune(cutoff = now() - 90 * day) {
      // 每批独立提交，把下一轮留给行情和其他请求。
      let more = false;
      try {
        more = db.query(`
          DELETE FROM event WHERE seq IN
            (SELECT seq FROM event WHERE machine=1 AND at<? LIMIT 256)`).run(cutoff).changes === 256;
      } catch (error) {
        console.error("清理旧事件失败，请检查磁盘空间和写权限，明天重试", error);
      }
      timer = more ? setTimeout(() => prune(cutoff), 1) : setTimeout(prune, day);
      timer.unref();
    }
    if (!readonly) prune();
    return {
      ...data,
      free() {
        if (file === ":memory:") return Infinity;
        const disk = statfsSync(file);
        return disk.bavail * disk.bsize;
      },
      close() {
        clearTimeout(timer);
        data.close();
      },
      ...modules(db, now),
      ...notes(db, now),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
export {copyStore,CopyError} from "./copy";
