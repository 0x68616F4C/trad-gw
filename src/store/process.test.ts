import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { openStore } from "./index";

const feed = { module: "m", output: "x", params: {} };
const item = { at: 1, known: 1, v: { value: 2 } };

test("写事务中强杀，另一进程只读和重开只看到完整批次", async () => {
  const dir = mkdtempSync("/tmp/gw-store-");
  const file = dir + "/data.db";
  const code = `
    import { openStore } from "./index";
    const s = openStore("${file}");
    const feed = ${JSON.stringify(feed)};
    s.add(feed,1,[${JSON.stringify(item)}]);
    const rows = Array.from({length:50000}, (_,i) => ({at:i+2,known:i+2,v:{value:i}}));
    Object.defineProperty(rows[40000],"v",{get(){
      console.log("ready");
      Bun.sleepSync(10000);
      return {value:0};
    }});
    s.add(feed,1,rows);
  `;
  const child = Bun.spawn([process.execPath,"-e",code], {
    cwd: import.meta.dir, stdout: "pipe", stderr: "inherit", timeout: 4000,
  });
  try {
    const line = await child.stdout.getReader().read();
    expect(new TextDecoder().decode(line.value).trim()).toBe("ready");
    const reader = openStore(file,{ readonly: true });
    try {
      expect(reader.read(feed,[0,60000])).toEqual([item]);
      expect(() => reader.add(feed,1,[{...item, at: 2, known: 2}])).toThrow();
    } finally { reader.close(); }
    child.kill("SIGKILL");
    await child.exited;
    expect(child.signalCode).toBe("SIGKILL");
    const s = openStore(file);
    try {
      expect(s.read(feed,[0,60000])).toEqual([item]);
      expect(s.add(feed,1,[{ ...item, at: 2, known: 2 }])).toBe(1);
    } finally { s.close(); }
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await child.exited;
    rmSync(dir,{recursive:true,force:true});
  }
});

test("写入包后、删除原行前强杀，重开只搬一次", async () => {
  const dir = mkdtempSync("/tmp/gw-move-");
  const file = dir + "/data";
  const code = `
    import { Database } from "bun:sqlite";
    import { openStore } from "./index";
    const s = openStore("${file}");
    const feed = ${JSON.stringify(feed)};
    const query = Database.prototype.query;
    Database.prototype.query = function(sql) {
      if (sql.startsWith("DELETE FROM fact") && query.call(this,"SELECT count(*) n FROM pack").get().n === 1)
        process.kill(process.pid,"SIGKILL");
      return query.call(this,sql);
    };
    s.keep(feed,true);
    s.add(feed,1,Array.from({length:1025},(_,at) => ({at,known:at,v:{at}})));
    s.close();
  `;
  const child = Bun.spawn([process.execPath,"-e",code],{cwd:import.meta.dir,timeout:4000,stderr:"inherit"});
  try {
    await child.exited;
    expect(child.signalCode).toBe("SIGKILL");
    const db = new Database(file);
    try {
      const counts = db.query("SELECT (SELECT count(*) FROM pack) packs,count(*) rows FROM fact");
      expect(counts.get()).toEqual({packs:0,rows:1025});
      const s = openStore(file);
      try {
        expect(s.read(feed,[0,Infinity])).toEqual(Array.from({length:1025},(_,at) => ({at,known:at,v:{at}})));
      } finally { s.close(); }
      expect(counts.get()).toEqual({packs:1,rows:1});
    } finally { db.close(); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
