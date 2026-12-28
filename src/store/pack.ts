import type { Database } from "bun:sqlite";

export type Row = {
  at:number; id:string; ver:number; rev:number; known:number; got:number; v:string; holes:string|null
};
type Edge = { seq:number; at:number; id:string };
const size = 1024;
const columns = ["at","id","ver","rev","known","got","holes"] as const;

function encode(rows: Row[]) {
  const head = columns.map(k => rows.map(r => r[k]));
  // v 已是单行 JSON，整列直接拼，避免把盘口解析、转义两遍。
  return [JSON.stringify(head),...rows.map(r => r.v)].join("\n");
}

function decode(data: Uint8Array): Row[] {
  const lines = Bun.zstdDecompressSync(data).toString().split("\n");
  const [at,id,ver,rev,known,got,holes] = JSON.parse(lines.shift()!);
  return lines.map((v,i) => ({
    at:at[i], id:id[i], ver:ver[i], rev:rev[i], known:known[i], got:got[i], holes:holes[i], v,
  }));
}

const overlap = "FROM pack WHERE feed=? AND hi>=? AND lo<?";
export function packs(db: Database) {
  const blob = db.query<{data:Uint8Array},[number]>("SELECT data FROM pack WHERE seq=?");
  const load = (seq:number) => decode(blob.get(seq)!.data);
  const hits = db.query<{seq:number},[number,number,string,number,string]>(`SELECT seq FROM pack
    WHERE feed=? AND (hi,last)>=(?,?) AND (lo,first)<=(?,?) ORDER BY seq DESC`);
  const end = db.query<{hi:number|null},[number]>("SELECT max(hi) hi FROM pack WHERE feed=?");

  function lookup(feed:number) {
    const hi = end.get(feed)!.hi ?? -Infinity;
    let cached = 0, rows:Row[] = [];
    return (at:number,id:string,ver:number) => {
      if (at > hi) return;
      for (const {seq} of hits.all(feed,at,id,at,id)) {
        if (seq !== cached) {
          rows = load(seq);
          cached = seq;
        }
        const old = rows.findLast(r => r.at === at && r.id === id && r.ver === ver);
        if (old) return old;
      }
    };
  }

  const state = db.query<{pending:number},[number]>("SELECT pending FROM feed WHERE id=? AND keep=1");
  const generation = db.query<{n:number},[]>("SELECT coalesce(max(seq),0) n FROM pack");
  const take = db.query<Row,[number]>(`SELECT at,id,ver,rev,known,got,v,holes FROM fact
    WHERE feed=? ORDER BY at,id,ver,rev LIMIT ${size}`);
  const jobs = new Map<number,ReturnType<typeof setImmediate>>();

  function move(feed:number, sync:boolean): boolean | Promise<boolean> {
    if ((state.get(feed)?.pending ?? 0) < size) return false;
    const seq = generation.get()!.n;
    const rows = take.all(feed);
    if (rows.length < size) return false;
    const tail = rows.at(-1)!;
    const body = encode(rows);
    const save = db.transaction((data:Uint8Array) => {
      const count = state.get(feed)?.pending ?? 0;
      if (count < size) return false;
      // 压缩期间可能有别的连接搬包，或有迟到的行插进前缀。前者看包号，后者看末行位置。
      if (db.query("SELECT 1 FROM pack NOT INDEXED WHERE seq>? AND feed=? LIMIT 1").get(seq,feed)) return true;
      if (!db.query(`SELECT 1 FROM (SELECT at,id,ver,rev FROM fact WHERE feed=?
        ORDER BY at,id,ver,rev LIMIT 1 OFFSET ${size-1}) WHERE (at,id,ver,rev)=(?,?,?,?)`)
        .get(feed,tail.at,tail.id,tail.ver,tail.rev)) return true;
      db.query("INSERT INTO pack(feed,lo,first,hi,last,data) VALUES(?,?,?,?,?,?)")
        .run(feed,rows[0]!.at,rows[0]!.id,tail.at,tail.id,data);
      db.query("DELETE FROM fact WHERE feed=? AND (at,id,ver,rev)<=(?,?,?,?)")
        .run(feed,tail.at,tail.id,tail.ver,tail.rev);
      db.query("UPDATE feed SET pending=pending-? WHERE id=?").run(size,feed);
      return count >= 2*size;
    }).immediate;
    if (sync || body.length < 256*1024) return save(Bun.zstdCompressSync(body,{level:1}));
    return Bun.zstdCompress(body,{level:1}).then(data => jobs.has(feed) && save(data));
  }

  // 每轮只搬一包，退出前收尾，强杀后按已提交的计数接着搬。
  function schedule(feed:number, pending:number) {
    if (pending < size || jobs.has(feed)) return;
    jobs.set(feed,setImmediate(async () => {
      try {
        const more = await move(feed,false);
        if (jobs.delete(feed) && more) schedule(feed,size);
      } catch (error) {
        jobs.delete(feed);
        console.error("行情仍在原表，请检查磁盘空间和数据库写权限后重试打包",error);
      }
    }));
  }
  function resume() {
    for (const {id,pending} of db.query<{id:number;pending:number},[]>("SELECT id,pending FROM feed WHERE keep=1").all())
      schedule(id,pending);
  }
  function finish() {
    const feeds = [...jobs.keys()];
    for (const timer of jobs.values()) clearImmediate(timer);
    jobs.clear();
    for (const feed of feeds) while (move(feed,true)) {}
  }

  function* boundaries(feed:number,a:number,b:number,forward:boolean) {
    const sql = forward ? `SELECT seq,lo at,first id ${overlap} ORDER BY lo,first`
      : `SELECT seq,hi at,last id ${overlap} ORDER BY hi DESC,last DESC`;
    const scan = db.prepare<Edge,number[]>(sql);
    try {
      yield* scan.iterate(feed,a,b);
      yield null;
    } finally { scan.finalize(); }
  }

  function* merge(feed:number,a:number,b:number,name:string,knownBy:number,forward:boolean,facts:Iterable<Row>) {
    const hidden = new Set(db.query<{ver:number},[string]>("SELECT ver FROM hidden WHERE name=?").all(name).map(r => r.ver));
    // 按 SQLite 的 UTF-8 字节序排身份。时间倒序时版本和修订仍是新的在前。
    const dir = forward ? 1 : -1;
    const position = (x:Row,y:Row|Edge) => dir*(x.at-y.at ||
      (x.id === y.id ? 0 : Buffer.compare(Buffer.from(x.id),Buffer.from(y.id))));
    const compare = (x:Row,y:Row) => position(x,y) || y.ver-x.ver || y.rev-x.rev;
    const pending:Row[] = [];
    const it:Iterator<Row,undefined> = facts[Symbol.iterator]();
    let next = it.next();
    for (const edge of boundaries(feed,a,b,forward)) {
      // 下一个包可能也有同一毫秒的修订，过了边界才能交给上层去重。
      while (pending.length || !next.done) {
        const top = pending.at(-1);
        const useFact = !next.done && (!top || compare(next.value,top)<0);
        const row = useFact ? next.value! : top!;
        if (edge && position(row,edge) >= 0) break;
        yield row;
        if (useFact) next = it.next();
        else pending.pop();
      }
      if (!edge) break;
      for (const r of load(edge.seq)) {
        if (r.at>=a && r.at<b && r.known<=knownBy && r.got<=knownBy && !hidden.has(r.ver)) pending.push(r);
      }
      pending.sort((x,y) => compare(y,x));
    }
  }
  return { lookup, schedule, resume, finish, merge };
}
