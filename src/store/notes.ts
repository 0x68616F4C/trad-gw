import type { Database } from "bun:sqlite";
import { type Feed, feedKey, noteKey, feedOf, type Span } from "../base/index";

type Mark = { feed: Feed; at: number; text: string; session: string };
type Pick = { feed: Feed; span: Span };

export function notes(db: Database, now: () => number) {
  const block = db.transaction((id: string, page: string, state: unknown, menu?: unknown) => {
    db.query("INSERT OR REPLACE INTO block VALUES(?,?,?)").run(id, page, JSON.stringify(state));
    if (menu === undefined) return;
    db.query("INSERT INTO idea(block,menu) VALUES(?,?)").run(id, JSON.stringify(menu));
    db.query(`DELETE FROM idea WHERE block=?1 AND seq < (
      SELECT seq FROM idea WHERE block=?1 ORDER BY seq DESC LIMIT 1 OFFSET 19)`).run(id);
  }).immediate;
  function previous(id: string): unknown {
    const row = db.query<{ menu: string }, [string]>(
      `SELECT menu FROM idea WHERE block=?1 AND menu <> (
        SELECT menu FROM idea WHERE block=?1 ORDER BY seq DESC LIMIT 1) ORDER BY seq DESC LIMIT 1`,
    ).get(id);
    if (row) return JSON.parse(row.menu);
  }
  const dropBlock = db.transaction((id: string) => {
    db.query("DELETE FROM idea WHERE block=?").run(id);
    db.query("DELETE FROM pick WHERE id=?").run(id);
    db.query("DELETE FROM block WHERE id=?").run(id);
  }).immediate;

  function setting(key: string, value?: string) {
    if (value !== undefined) {
      db.query("INSERT OR REPLACE INTO setting VALUES(?,?)").run(key, value);
    }
    return db.query<{value: string}, [string]>("SELECT value FROM setting WHERE key=?").get(key)?.value ?? null;
  }
  function blocks(page: string) {
    return db.query<{ id: string; menu: string }, [string]>("SELECT id,menu FROM block WHERE page=? ORDER BY id")
      .all(page).map((r) => ({ id: r.id, menu: JSON.parse(r.menu) as unknown }));
  }
  function pick(id: string, { feed, span }: Pick) {
    db.query("INSERT OR REPLACE INTO pick VALUES(?,?,?,?)").run(id, feedKey(feed), ...span);
  }
  function picks() {
    return db.query<{ id: string; feed: string; start: number; end: number }, []>("SELECT * FROM pick ORDER BY id")
      .all().map((r) => ({ id: r.id, feed: feedOf(r.feed), span: [r.start, r.end] as Span }));
  }
  function lastPick(id?: string) {
    // pick 用 REPLACE，每次选择都会拿到新的行号。
    const r = db.query<{ id: string; feed: string; start: number; end: number }, [string|null]>(
      "SELECT * FROM pick WHERE ?1 IS NULL OR id=?1 ORDER BY rowid DESC LIMIT 1",
    ).get(id ?? null);
    return r ? { id: r.id, feed: feedOf(r.feed), span: [r.start, r.end] as Span } : null;
  }
  function sessions() {
    return db.query<{ session: string; marks: number }, []>(
      "SELECT session, count(*) AS marks FROM mark GROUP BY session ORDER BY max(id) DESC",
    ).all();
  }
  function forget(session: string) {
    const rows = db.query<{family:string}, [string]>("DELETE FROM mark WHERE session=? RETURNING family").all(session);
    return new Set(rows.map(r => r.family));
  }
  function mark({ feed, at, text, session }: Mark, shown = text) {
    db.query("INSERT INTO mark(feed,at,text,session,shown,family) VALUES(?,?,?,?,?,?)")
      .run(feedKey(feed), at, text, session, shown, noteKey(feed));
  }
  function related(key: string) {
    return db.query<{feed:string; at:number; text:string; session:string}, [string]>(
      "SELECT feed,at,shown AS text,session FROM mark WHERE family=? ORDER BY at,id",
    ).all(key).map(r => ({...r, feed:feedOf(r.feed)}));
  }
  function marks(feed: Feed) {
    return db.query<{ id: number; at: number; text: string; session: string }, [string]>(
      "SELECT id,at,text,session FROM mark WHERE feed=? ORDER BY at,id",
    ).all(feedKey(feed)).map((r) => ({ ...r, feed }));
  }
  function event(who: string, action: string, kind: "action" | "machine" = "action") {
    db.query("INSERT INTO event(who,at,action,machine) VALUES(?,?,?,?)").run(who, now(), action, Number(kind === "machine"));
  }
  function events(prefix = "", limit?: number) {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
      throw Error("事件条数请填非负整数");
    }
    // 先按编号倒序截取，展示时仍按写入顺序。
    return db.query<{ who: string; at: number; action: string }, [string, number]>(`
      SELECT who, at, action FROM event
      WHERE ?1 = '' OR substr(action, 1, length(?1)) = ?1
      ORDER BY seq DESC LIMIT ?2`).all(prefix, limit ?? -1).reverse();
  }
  return { block, blocks, dropBlock, setting, pick, picks, lastPick, mark, marks, related, sessions, forget, previous, event, events };
}
