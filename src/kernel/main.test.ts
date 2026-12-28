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

test("启动时只清理超过一天的网关导出文件",async()=>{
  const {mkdirSync,utimesSync}=await import("node:fs");
  const home=mkdtempSync("/tmp/gw-export-");
  const dir=home+"/tmp/";
  try {
    mkdirSync(dir);
    const old=dir+crypto.randomUUID()+".csv", recent=dir+crypto.randomUUID()+".txt", other=dir+"自存.csv";
    for(const path of [old,recent,other]) writeFileSync(path,"内容");
    for(const path of [old,other]) utimesSync(path,1,1);
    const k=openKernel({home,build:"test"});
    try {expect([old,recent,other].map(existsSync)).toEqual([false,true,true]);}
    finally {await k.close();}
  } finally {rmSync(home,{recursive:true,force:true});}
});

test("换版交接时旧程序不能抢先启动，新程序失败也不会永久锁住",async()=>{
  const home=mkdtempSync("/tmp/gw-next-");
  const old={home,build:"1700000000000-old"},build="1700000000001-new";
  let kernel=openKernel(old);
  try {
    await kernel.close(build);
    expect(()=>{kernel=openKernel(old)}).toThrow(/换版/);
    kernel=openKernel({home,build});
    await kernel.close("1700000000002-next");
    await Bun.sleep(1100);
    kernel=openKernel(old);
  } finally {
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});
