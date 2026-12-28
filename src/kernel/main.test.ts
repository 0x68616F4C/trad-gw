import {test, expect, spyOn} from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, statSync, existsSync } from "node:fs";
import { openKernel } from "./main";
import * as hubs from "./hub";

test("正式供需层收到 Date.now 原函数，日志满 5 MB 只保留一份旧文件",async()=>{
  const home=mkdtempSync("/tmp/gw-clock-");
  const log=home+"/kernel.log";
  const spy=spyOn(hubs,"openHub");
  try {
    for (let i=0;i<2;i++) {
      writeFileSync(log,Buffer.alloc(5*1024**2));
      const k=openKernel({home,build:"test"});
      try {
        expect(spy.mock.calls.at(-1)?.[0].now).toBe(Date.now);
        expect(statSync(log+".1").size).toBe(5*1024**2);
        expect(statSync(log).size).toBeLessThan(1024);
        expect(existsSync(log+".2")).toBeFalse();
      } finally {await k.close();}
    }
  } finally {
    spy.mockRestore();
    rmSync(home,{recursive:true,force:true});
  }
});
