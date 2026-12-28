import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { openStore } from "./index";

test("只清超过九十天的机器事件，分批之间可以写入", async () => {
  const dir = mkdtempSync("/tmp/gw-events-");
  let time = 0;
  const open = () => openStore(dir + "/data", () => time);
  let s = open();
  try {
    s.event("kernel", "提交");
    for (let i=0; i<800; i++) s.event("同名", "坏行", "machine");
    time++;
    s.event("同名", "核对", "machine");
    s.close();
    time += 90 * 86400000;
    s = open();
    expect(s.events("坏行").length).toBeGreaterThan(0);
    const feed = {module:"test", output:"price", params:{}};
    s.add(feed, 1, [{at:1, known:1, v:{price:10}}]);
    for (let i=0; i<100 && s.events("坏行",1).length; i++) await Bun.sleep(5);
    expect(s.events().map(e=>e.action)).toEqual(["提交","核对"]);
    expect(s.read(feed, [0,2])[0]?.v.price).toBe(10);
  } finally {
    s.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
