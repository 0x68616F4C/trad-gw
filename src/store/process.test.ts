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
