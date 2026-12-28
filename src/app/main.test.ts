import { expect,test } from "bun:test";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { connect, type Client } from "../door";

test("十起一活、强杀后重起、换版后老客人也接回来，终止不到一秒",async()=>{
  const home=mkdtempSync("/tmp/gw-main-");
  const argv=[process.execPath,import.meta.dir+"/main.ts"];
  const jobs=Array.from({length:10},()=>Bun.spawn([...argv,"kernel"],{
    env:{...process.env,GW_HOME:home,GW_BUILD:"a"},stderr:"inherit",
  }));
  const clients: Client[]=[];
  const pid=()=>Number(readFileSync(home+"/kernel.pid","utf8"));
  async function wait(f:()=>boolean) {
    for (let i=0;i<250;i++) {
      if (f()) return;
      await Bun.sleep(8);
    }
    throw Error("内核没按时切换");
  }
  try {
    await wait(()=>jobs.filter(p=>p.exitCode===0).length===9 && existsSync(home+"/gw.sock"));
    const first=jobs.find(p=>p.exitCode===null)!;
    expect(pid()).toBe(first.pid);
    const old=await connect({as:"start",build:"a"},{home,argv});
    clients.push(old);
    await old.call({do:"setting",key:"theme",value:"dark"});
    first.kill("SIGKILL");
    await first.exited;
    await wait(()=>old.connected && pid()!==first.pid);
    expect(await old.call({do:"setting",key:"theme"})).toBe("dark");
    const second=pid();
    const next=await connect({as:"agent",build:"b"},{home,argv});
    clients.push(next);
    expect(pid()).not.toBe(second);
    await wait(()=>old.connected && old.build==="b");
    expect(await old.call({do:"find"})).toHaveProperty("blocks");
    const last=pid();
    for (const c of clients) c.close();
    const t=performance.now();
    process.kill(last,"SIGTERM");
    await wait(()=>!existsSync(home+"/kernel.pid"));
    console.log("SIGTERM 收尾毫秒",performance.now()-t);
    expect(performance.now()-t).toBeLessThan(1000);
  } finally {
    for(const c of clients)c.close();
    for(const j of jobs) if(j.exitCode===null && !j.signalCode) j.kill();
    await Promise.all(jobs.map(p=>p.exited));
    if(existsSync(home+"/kernel.pid")) {
      const n=pid();
      if(n>1) try {process.kill(n,"SIGTERM")} catch {}
      await Bun.sleep(100);
    }
    rmSync(home,{recursive:true,force:true});
  }
},9000);

test("十个新旧客人同时接入只升级一次，迟来的旧客人不能降级",async()=>{
  const home=mkdtempSync("/tmp/gw-builds-");
  const argv=[process.execPath,import.meta.dir+"/main.ts"];
  const a="1700000000000-old",b="1700000000001-new";
  const clients:Client[]=[];
  async function guest(build:string){
    const c=await connect({as:"agent",build},{home,argv});
    clients.push(c);
    return c;
  }
  try {
    await guest(a);
    await Promise.all(Array.from({length:10},(_,i)=>guest(i%2?a:b)));
    const old=await guest(a);
    expect(old.build).toBe(b);
    expect(await old.call({do:"find"})).toHaveProperty("blocks");
    expect(readFileSync(home+"/kernel.log","utf8").match(/启动 /g)).toHaveLength(2);
  }finally{
    for(const c of clients)c.close();
    if(existsSync(home+"/kernel.pid"))process.kill(Number(readFileSync(home+"/kernel.pid","utf8")),"SIGTERM");
    for(let i=0;i<100&&existsSync(home+"/kernel.pid");i++)await Bun.sleep(10);
    rmSync(home,{recursive:true,force:true});
  }
});

test("重复窗口服务和不存在的图只报一句，退出码为一",async()=>{
  const home=mkdtempSync("/tmp/gw-cli-");
  const {openKernel}=await import("../kernel");
  const kernel=openKernel({home,build:"dev",approve:async()=>"no"});
  const desk=await connect({as:"desk",build:"dev"},{home});
  try{
    for(const args of [["desk"],["block","999"]]){
      const child=Bun.spawn([process.execPath,import.meta.dir+"/main.ts",...args],{
        env:{GW_HOME:home},stdin:"pipe",stderr:"pipe",stdout:"ignore",timeout:2500
      });
      const message=await child.stderr.text();
      expect(await child.exited).toBe(1);
      expect(message.trim()).toMatch(args[0]==="desk"?/^已有界面连接.*$/:/^找不到块 999.*已有行情.*$/);
    }
  }finally{desk.close();await kernel.close();rmSync(home,{recursive:true,force:true})}
});
