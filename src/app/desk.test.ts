import {test,expect} from "bun:test";
import {mkdtempSync,rmSync} from "node:fs";
import {connect} from "../door";
import {retryDelay} from "./desk";

test("界面没启动也只有一个接法，杀掉后补起，内核退出时一起退",async()=>{
  const home=mkdtempSync("/tmp/gw-desk-");
  const env={GW_HOME:home,PATH:home,GW_BUILD:"test"};
  const p=Bun.spawn([process.execPath,import.meta.dir+"/main.ts","kernel"],{env});
  const children=()=>Bun.spawnSync(["/usr/bin/pgrep","-P",String(p.pid)]).stdout.toString().trim().split(/\s+/).map(Number).filter(Boolean);
  async function wait(ok:()=>boolean){
    for(let i=0;i<100;i++){if(ok())return;await Bun.sleep(15)}
    throw Error("请检查接法进程的生命周期");
  }
  try{
    await wait(()=>children().length===1);
    const first=children()[0]!;
    const c=await connect({as:"start",build:"test"},{home});
    try {
      let error="";
      for(let i=0;i<100;i++){
        try{await c.call({do:"open",argv:["true"],label:"测试"})}
        catch(e){error=String(e)}
        if(!error.includes("请先连接"))break;
        await Bun.sleep(10);
      }
      expect(error).toContain("Executable not found");
      process.kill(first,"SIGKILL");
      await wait(()=>children().length===1 && children()[0]!==first);
      const second=children()[0]!;
      c.close();
      p.kill();
      await p.exited;
      await wait(()=>{try{process.kill(second,0);return false}catch{return true}});
    } finally {c.close()}
  }finally{
    p.kill();
    await p.exited;
    rmSync(home,{recursive:true,force:true});
  }
});


test("接法反复退出时指数退避，稳定十秒再回到起点",()=>{
  let delay=0;
  const waits=Array.from({length:10},()=>delay=retryDelay(delay,9999));
  expect(waits).toEqual([250,500,1000,2000,4000,8000,16000,30000,30000,30000]);
  expect(retryDelay(delay,10000)).toBe(250);
});
