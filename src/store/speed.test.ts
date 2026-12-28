import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { openStore } from "./index";

test("百万根分钟线中读三千根", () => {
  const dir = mkdtempSync("/tmp/gw-speed-");
  const s = openStore(dir + "/data.db");
  const feed = { module: "m", output: "candles", params: { period: "1m" } };
  try {
    const step = 60000;
    for (let start = 0; start < 1000000; start += 10000) {
      const batch = Array.from({ length: 10000 }, (_,i) => ({
        at: (start+i)*step, known: (start+i+1)*step,
        v: { open: 105.25, high: 106, low: 104, close: 105, volume: start+i, turnover: (start+i)*105 },
      }));
      expect(s.add(feed,1,batch)).toBe(10000);
    }
    const times: number[] = [];
    for (let i = 1; i <= 9; i++) {
      const start = i*100000;
      const t = performance.now();
      const rows = s.read(feed,[start*step,(start+3000)*step]);
      times.push(performance.now()-t);
      expect(rows.length).toBe(3000);
      expect(rows[0]?.v.volume).toBe(start);
      expect(rows.at(-1)?.v.volume).toBe(start+2999);
    }
    console.info("读取耗时（毫秒）", times.map(t => t.toFixed(2)).join(", "));
    expect(times.sort((a,b) => a-b)[4]!).toBeLessThan(20);
  } finally {
    s.close();
    rmSync(dir,{recursive:true,force:true});
  }
},9500);
