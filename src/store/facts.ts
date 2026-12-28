import type { Database } from "bun:sqlite";
import { feedKey, feedOf, type Feed, type Item, type Span } from "../base/index";
import { type Row, packs } from "./pack";

type ReadOptions = { by?:number; knownBy?: number; last?: number; first?: number };

function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [a,b] of spans) {
    const prev = out.at(-1);
    if (prev && a <= prev[1]) prev[1] = Math.max(prev[1],b);
    else out.push([a,b]);
  }
  return out;
}

export function facts(db: Database, now: () => number, readonly: boolean) {
  const archive = packs(db);
  if (!readonly) archive.resume();
  const find = db.query<{id:number; fields:string; keep:number; pending:number}, [string]>("SELECT id,fields,keep,pending FROM feed WHERE key=?");
  const register = db.query("INSERT OR IGNORE INTO feed(key) VALUES(?)");
  function ensure(feed: Feed) {
    const key = feedKey(feed);
    const row = find.get(key);
    if (row) return row;
    register.run(key);
    return find.get(key)!;
  }

  const previous = db.query<{ rev:number; known:number; v:string; holes:string|null }, [number,number,string,number]>(
    "SELECT rev,known,v,holes FROM fact WHERE feed=? AND at=? AND id=? AND ver=? ORDER BY rev DESC LIMIT 1");
  const insert = db.query("INSERT INTO fact(feed,at,id,ver,rev,known,got,v,holes) VALUES(?,?,?,?,?,?,?,?,?)");
  const latest = db.query<{got:number},[]>("SELECT got FROM receipt WHERE id=1");
  const add = db.transaction((feed: Feed, by: number, items: Item[]) => {
    const { id:key, fields, keep, pending } = ensure(feed);
    const packed = archive.lookup(key);
    const names: string[] = JSON.parse(fields);
    const size = names.length;
    const positions = new Map(names.map((name,i) => [name,i]));
    // 全库共用收件时间，回拨和重开都不能让后来写的修订提前出现。
    const last = latest.get()?.got ?? -Infinity;
    const got = Math.max(now(),last);
    let count = 0;
    for (const item of items) {
      if (item.final === false) continue;
      const { at, id = "", known, v } = item;
      const values: unknown[] = [];
      const keys = Object.keys(v);
      for (const name of keys) {
        let i = positions.get(name);
        if (i === undefined) {
          i = names.length;
          positions.set(name,i);
          names.push(name);
        }
        values[i] = v[name];
      }
      // 尾部缺字段直接截短，保证扩列前后的同一行仍能按字节去重。
      // JSON 会把数组空位转成 null，只有中间缺位才另记下标。
      let holes: string | null = null;
      if (values.length > keys.length) {
        const missing: number[] = [];
        for (let i = 0; i < values.length; i++) if (!(i in values)) missing.push(i);
        holes = JSON.stringify(missing);
      }
      const body = JSON.stringify(values);
      const old = previous.get(key,at,id,by) ?? packed(at,id,by);
      if (old?.known === known && old.v === body && old.holes === holes) continue;
      insert.run(key,at,id,by,(old?.rev ?? 0)+1,known,got,body,holes);
      count++;
    }
    if (names.length !== size) db.query("UPDATE feed SET fields=? WHERE id=?").run(JSON.stringify(names),key);
    if (count && got > last) db.query("INSERT OR REPLACE INTO receipt VALUES(1,?)").run(got);
    if (keep && count) {
      db.query("UPDATE feed SET pending=? WHERE id=?").run(pending+count,key);
      archive.schedule(key,pending+count);
    }
    return count;
  }).immediate;

  const visible = "ver NOT IN (SELECT ver FROM hidden WHERE name=?)";
  const sql = (forward: boolean) => `
    SELECT at,id,ver,rev,known,got,v,holes FROM fact
    WHERE feed=? AND at>=? AND at<? AND ${visible} AND known<=? AND got<=?
    ORDER BY ${forward ? "at,id" : "at DESC,id DESC"},ver DESC,rev DESC`;
  // 字段名和数据必须来自同一个快照，否则并发扩列时会读到未知下标。
  const snapshot = db.transaction((feed: Feed, [a,b]: Span, {knownBy = Infinity,last,first,by}: ReadOptions): Item[] => {
    const key = find.get(feedKey(feed));
    if (first !== undefined && last !== undefined) throw Error("请只选 first 或 last 其中一项");
    const limit = first ?? last ?? Infinity;
    if (!key || limit <= 0 || !(a < b)) return [];
    const names: string[] = JSON.parse(key.fields);
    const out: Item[] = [];
    let prev: Row | undefined;
    // 只改变时间和身份的顺序，修订始终取最新一版。提前结束时也要释放游标。
    const scan = db.prepare<Row,[number,number,number,string,number,number]>(sql(first !== undefined));
    try {
      const rows = scan.iterate(key.id,a,b,feed.module,knownBy,knownBy);
      for (const row of archive.merge(key.id,a,b,feed.module,knownBy,first !== undefined,rows)) {
        if (by !== undefined && row.ver !== by) continue;
        if (prev && prev.at === row.at && prev.id === row.id) continue;
        prev = row;
        const values: unknown[] = JSON.parse(row.v);
        const v: Item["v"] = {};
        for (let i = 0; i < values.length; i++) {
          const name = names[i]!;
          if (name === "__proto__") Object.defineProperty(v,name,{value:values[i],enumerable:true,writable:true,configurable:true});
          else v[name] = values[i];
        }
        if (row.holes) for (const i of JSON.parse(row.holes) as number[]) delete v[names[i]!];
        const item: Item = { at: row.at, known: row.known, v };
        if (row.id) item.id = row.id;
        out.push(item);
        if (out.length >= limit) break;
      }
    } finally { scan.finalize(); }
    return first === undefined ? out.reverse() : out;
  }).deferred;
  function read(feed: Feed, span: Span, options: ReadOptions = {}): Item[] {
    return snapshot(feed,span,options);
  }

  const write = db.transaction((feed: Feed, by: number, [a,b]: Span) => {
    if (!(a < b)) throw new Error("请让收过的起点早于终点");
    const id = ensure(feed).id;
    const hit = db.query<{lo:number|null;hi:number|null},number[]>(`
      SELECT min(start) lo,max(end) hi FROM cover
      WHERE feed=? AND ver=? AND end>=? AND start<=?`).get(id,by,a,b)!;
    if (hit.lo !== null && hit.hi !== null) {
      db.query("DELETE FROM cover WHERE feed=? AND ver=? AND end>=? AND start<=?").run(id,by,a,b);
      a = Math.min(a,hit.lo);
      b = Math.max(b,hit.hi);
    }
    db.query("INSERT INTO cover VALUES(?,?,?,?)").run(id,by,a,b);
  }).immediate;
  // 未落盘的尾巴仅供本进程读取。断开和检查点都只写已过传输余量的部分。
  type Line = { by:number; span:Span; confirmed:Span[]; stop():void };
  const listening = new Map<string, Line>();
  function cover(feed: Feed, by: number, span: Span) {
    write(feed,by,span);
    const line = listening.get(feedKey(feed));
    if (line?.by === by && span[1] > line.span[0]) {
      line.confirmed.push(span);
      line.confirmed = merge(line.confirmed.sort((a,b) => a[0]-b[0]));
    }
  }
  function listen(feed: Feed, by: number, from: number, margin = 1000) {
    const key = feedKey(feed);
    const span: Span = [from,from];
    let saved = from;
    // 核对发现抽样时，撤回本次连接的推断，保留接通前和其间历史实际确认的范围。
    const confirmed = db.query<{start:number;end:number},[string,number,number]>(`
      SELECT start,end FROM cover WHERE feed=(SELECT id FROM feed WHERE key=?) AND ver=? AND end>?`)
      .all(key,by,from).map((r):Span => [r.start,r.end]);
    function flush() {
      const end = span[1] - margin;
      if (end <= saved) return;
      write(feed, by, [from,end]);
      saved = end;
    }
    function stop() {
      flush();
      listening.delete(key);
    }
    const line = {by,span,confirmed,stop};
    listening.set(key,line);
    return {
      heard(time: number) {
        span[1] = Math.max(span[1],time);
        if (saved === from || span[1] - saved >= 60000) flush();
      },
      discard() {
        if (saved > from) db.transaction(() => {
          const id = ensure(feed).id;
          db.query("DELETE FROM cover WHERE feed=? AND ver=? AND end>? AND start>=?").run(id,by,from,from);
          db.query("UPDATE cover SET end=? WHERE feed=? AND ver=? AND end>? AND start<?").run(from,id,by,from,from);
          for (const range of line.confirmed) write(feed,by,range);
        }).immediate();
        listening.delete(key);
      },
      stop
    };
  }
  function ranges(feed: Feed,a: number,b: number): Span[] {
    const key = feedKey(feed);
    const rows = db.query<{start:number;end:number},[string,string,number,number]>(`
      SELECT start,end FROM cover WHERE feed=(SELECT id FROM feed WHERE key=?) AND ${visible}
      AND end>? AND start<? ORDER BY start,end`).all(key,feed.module,a,b);
    const spans = rows.map((r):Span => [r.start,r.end]);
    const live = listening.get(key);
    if (live && live.span[0] < b && live.span[1] > a && live.span[0] < live.span[1] &&
        !db.query("SELECT 1 FROM hidden WHERE name=? AND ver=?").get(feed.module,live.by)) {
      spans.push(live.span);
      spans.sort((x,y) => x[0]-y[0]);
    }
    return merge(spans);
  }
  function covers(feed: Feed, [a,b]: Span = [-Infinity,Infinity]) { return ranges(feed,a,b); }
  function gaps(feed: Feed,[a,b]: Span): Span[] {
    const out: Span[] = [];
    for (const [lo,hi] of ranges(feed,a,b)) {
      if (a < lo) out.push([a,lo]);
      a = Math.max(a,hi);
    }
    if (a < b) out.push([a,b]);
    return out;
  }
  const keep = db.transaction((feed: Feed, on: boolean) => {
    const { id } = ensure(feed);
    const pending = on ? db.query<{n:number},[number]>("SELECT count(*) n FROM fact WHERE feed=?").get(id)!.n : 0;
    db.query("UPDATE feed SET keep=?,pending=? WHERE id=?").run(Number(on),pending,id);
    archive.schedule(id,pending);
  }).immediate;
  function kept(): Feed[] {
    return db.query<{key:string},[]>("SELECT key FROM feed WHERE keep=1 ORDER BY id").all().map(r => feedOf(r.key));
  }
  function close() {
    for (const line of listening.values()) line.stop();
    try { archive.finish(); } finally { db.close(); }
  }
  return { add, read, listen, cover, covers, gaps, keep, kept, close };
}
