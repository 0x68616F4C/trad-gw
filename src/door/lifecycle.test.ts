import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { fakeDesk } from "../desk";
import { openKernel } from "../kernel";
import { connect } from "./index";

const homeDir = () => mkdtempSync("/tmp/gw-door-life-");

test("只有拿到锁且开始监听的内核通知应用启动接法", async () => {
  const home = homeDir();
  const script = `import {runKernel} from ${JSON.stringify(import.meta.dir + "/../kernel/index.ts")};
    await runKernel("test", () => console.log("ready"));`;
  const spawn = () => Bun.spawn([process.execPath, "-e", script], {
    env: { ...process.env, GW_HOME: home }, stdout: "pipe", timeout: 3000
  });
  const first = spawn();
  try {
    for (let i=0; i<100 && !existsSync(home+"/gw.sock"); i++) await Bun.sleep(10);
    expect(existsSync(home+"/gw.sock")).toBeTrue();
    const second = spawn();
    expect(await second.exited).toBe(0);
    expect(await second.stdout.text()).toBe("");
    first.kill();
    expect(await first.exited).toBe(0);
    expect(await first.stdout.text()).toBe("ready\n");
  } finally {
    first.kill();
    await first.exited;
    rmSync(home,{recursive:true,force:true});
  }
});

test("接法不能启动缺席的内核", async () => {
  const home = homeDir();
  const argv = [process.execPath,"-e",'await Bun.write(process.env.GW_HOME+"/started","yes")'];
  let watched = false;
  const desk = {...fakeDesk(), watch() { watched = true; return () => {}; }};
  try {
    await expect(connect({as:"desk",build:"test"},{home,argv,desk})).rejects.toThrow(/内核/);
    expect(watched).toBeFalse();
    await Bun.sleep(80);
    expect(existsSync(home+"/started")).toBeFalse();
  } finally { rmSync(home,{recursive:true,force:true}); }
});

test("接法加入和离开不续期，最后一个客人离开十分钟后随内核断开", async () => {
  const home = homeDir();
  let time = 0;
  const kernel = openKernel({home,build:"test",now:()=>time});
  const opts = {home,argv:["/usr/bin/true"],desk:fakeDesk()};
  const guest = await connect({as:"start",build:"test"},opts);
  const first = await connect({as:"desk",build:"test"},opts);
  try {
    time += 700000;
    await Bun.sleep(100);
    expect(guest.connected).toBeTrue();
    guest.close();
    await Bun.sleep(30);
    time += 590000;
    first.close();
    await Bun.sleep(30);
    const desk = await connect({as:"desk",build:"test"},opts);
    try {
      expect(desk.connected).toBeTrue();
      time += 10000;
      await Bun.sleep(180);
      expect(desk.connected).toBeFalse();
      expect(desk.gone).toBeInstanceOf(Promise);
      await desk.gone;
      await kernel.gone;
    } finally { desk.close(); }
  } finally {
    first.close();
    guest.close();
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});
