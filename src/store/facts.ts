import type { Database } from "bun:sqlite";
import { feedKey, feedOf, type Feed, type Item, type Span } from "../base/index";

type ReadOptions = { knownBy?: number; last?: number };
type Row = { at: number; id: string; known: number; v: string };

function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [a,b] of spans) {
    const prev = out.at(-1);
    if (prev && a <= prev[1]) prev[1] = Math.max(prev[1],b);
    else out.push([a,b]);
  }
  return out;
}

export function facts(db: Database, now: () => number) {
  const find = db.query<{id:number}, [string]>("SELECT id FROM feed WHERE key=?");
  const register = db.query("INSERT OR IGNORE INTO feed(key) VALUES(?)");
  function ensure(feed: Feed) {
    const key = feedKey(feed);
    const row = find.get(key);
    if (row) return row.id;
    register.run(key);
    return find.get(key)!.id;
  }

  const previous = db.query<Pick<Row,"known"|"v">, [number,number,string,number]>(
    "SELECT known,v FROM fact WHERE feed=? AND at=? AND id=? AND ver=? ORDER BY seq DESC LIMIT 1");
  const insert = db.query("INSERT INTO fact(feed,at,id,ver,known,got,v) VALUES(?,?,?,?,?,?,?)");
  const add = db.transaction((feed: Feed, by: number, items: Item[]) => {
    const key = ensure(feed);
    const got = now();
    let count = 0;
    for (const item of items) {
      if (item.final === false) continue;
      const { at, id = "", known, v } = item;
      // 种类的字段只含标量和档位数组，字段顺序不表示修订。
      const body = JSON.stringify(v,Object.keys(v).sort());
      const old = previous.get(key,at,id,by);
      if (old?.known === known && old.v === body) continue;
      insert.run(key,at,id,by,known,got,body);
      count++;
    }
    return count;
  }).immediate;

  const visible = "ver NOT IN (SELECT ver FROM hidden WHERE name=?)";
  const sql = `
    SELECT at,id,known,v FROM fact
    WHERE feed=? AND at>=? AND at<? AND ${visible} AND known<=? AND got<=?
    ORDER BY at DESC,id DESC,ver DESC,seq DESC`;
  function read(feed: Feed, [a,b]: Span, {knownBy = Infinity,last = Infinity}: ReadOptions = {}): Item[] {
    const key = find.get(feedKey(feed));
    if (!key || last <= 0) return [];
    const out: Item[] = [];
    let prev: Row | undefined;
    // 索引把优先的版本排在前面，取最近几条时不用遍历整段。
    // last 提前结束时游标仍在行上，必须释放后再查。
    const scan = db.prepare<Row,[number,number,number,string,number,number]>(sql);
    try {
      for (const row of scan.iterate(key.id,a,b,feed.module,knownBy,knownBy)) {
        if (prev && prev.at === row.at && prev.id === row.id) continue;
        prev = row;
        const item: Item = { at: row.at, known: row.known, v: JSON.parse(row.v) };
        if (row.id) item.id = row.id;
        out.push(item);
        if (out.length >= last) break;
      }
    } finally { scan.finalize(); }
    return out.reverse();
  }

  const cover = db.transaction((feed: Feed, by: number, [a,b]: Span) => {
    if (!(a < b)) throw new Error("请让收过的起点早于终点");
    db.query("INSERT INTO cover VALUES(?,?,?,?)").run(ensure(feed),by,a,b);
  }).immediate;
  function covers(feed: Feed): Span[] {
    const rows = db.query<{start:number;end:number},[string,string]>(`
      SELECT start,end FROM cover WHERE feed=(SELECT id FROM feed WHERE key=?) AND ${visible}
      ORDER BY start,end`).all(feedKey(feed),feed.module);
    return merge(rows.map(r => [r.start,r.end]));
  }
  function gaps(feed: Feed,[a,b]: Span): Span[] {
    const out: Span[] = [];
    for (const [lo,hi] of covers(feed)) {
      if (lo >= b) break;
      if (a < lo) out.push([a,lo]);
      a = Math.max(a,hi);
    }
    if (a < b) out.push([a,b]);
    return out;
  }
  const keep = db.transaction((feed: Feed, on: boolean) => {
    db.query("UPDATE feed SET keep=? WHERE id=?").run(Number(on),ensure(feed));
  }).immediate;
  function kept(): Feed[] {
    return db.query<{key:string},[]>("SELECT key FROM feed WHERE keep=1 ORDER BY id").all().map(r => feedOf(r.key));
  }
  return { add, read, cover, covers, gaps, keep, kept };
}
