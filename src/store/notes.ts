import type { Database } from "bun:sqlite";
import { type Feed, feedKey, feedOf, type Span } from "../base/index";

type Mark = { feed: Feed; at: number; text: string; session: string };
type Pick = { feed: Feed; span: Span };
export type Idea = { menu: unknown; picks: Pick[]; marks: Mark[]; lines: [string, string, string] };

export function notes(db: Database, now: () => number) {
  function block(id: string, page: string, menu: unknown) {
    db.query("INSERT OR REPLACE INTO block VALUES(?,?,?)").run(id, page, JSON.stringify(menu));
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
  function mark({ feed, at, text, session }: Mark) {
    db.query("INSERT INTO mark(feed,at,text,session) VALUES(?,?,?,?)").run(feedKey(feed), at, text, session);
  }
  function marks(feed: Feed) {
    return db.query<{ id: number; at: number; text: string; session: string }, [string]>(
      "SELECT id,at,text,session FROM mark WHERE feed=? ORDER BY at,id",
    ).all(feedKey(feed)).map((r) => ({ ...r, feed }));
  }
  function idea(name: string, snapshot: Idea) {
    db.query("INSERT INTO idea(name,at,snapshot) VALUES(?,?,?)").run(name, now(), JSON.stringify(snapshot));
  }
  function ideas(name: string) {
    return db.query<{ at: number; snapshot: string }, [string]>(
      "SELECT at,snapshot FROM idea WHERE name=? ORDER BY seq",
    )
      .all(name).map((r) => ({ at: r.at, snapshot: JSON.parse(r.snapshot) as Idea }));
  }
  function event(who: string, action: string) {
    db.query("INSERT INTO event(who,at,action) VALUES(?,?,?)").run(who, now(), action);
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
  return { block, blocks, pick, picks, mark, marks, idea, ideas, event, events };
}
