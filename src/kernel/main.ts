import { Database } from "bun:sqlite";
import { appendFileSync, lstatSync, mkdirSync, renameSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gatewayHome, gatewayArgv, older } from "../door";
import { openNet, type Net } from "../net";
import { openStore, type Store } from "../store";
import { touchId } from "../touchid";
import { openModules, type Approver, type Modules } from "./modules";
import { openDoor } from "./door";
import { alarm } from "./alarm";

type Options = {
  build:string; home?:string; now?:()=>number; argv?:string[]; net?:Net; approve?:Approver;
};

function log(home:string,message:string) {
  const path=join(home,"kernel.log");
  const text=new Date().toISOString()+" "+message.slice(0,4096)+"\n";
  try {
    if((lstatSync(path,{throwIfNoEntry:false})?.size??0)+Buffer.byteLength(text)>5*1024**2)
      renameSync(path,path+".1");
    appendFileSync(path,text,{mode:0o600});
  } catch { /* 日志目录不可写也要释放锁。 */ }
}

function cleanExports(home:string) {
  const dir=join(home,"tmp");
  try {
    if(!lstatSync(dir,{throwIfNoEntry:false})?.isDirectory()) return;
    const cutoff=Date.now()-86400000;
    for(const name of readdirSync(dir)) {
      if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(csv|txt)$/.test(name)) continue;
      const path=join(dir,name), file=lstatSync(path,{throwIfNoEntry:false});
      if(file?.isFile() && file.mtimeMs<=cutoff) rmSync(path,{force:true});
    }
  } catch(e) { log(home,"清理导出文件失败 "+String(e)); }
}

export class Running extends Error {}

export function openKernel(o:Options) {
  const home=gatewayHome(o.home), now=o.now??Date.now;
  mkdirSync(home,{recursive:true,mode:0o700});
  const dir=lstatSync(home);
  if(!dir.isDirectory() || dir.uid!==process.getuid?.() || (dir.mode&0o022))
    throw Error("请将 GW_HOME 设为自己的目录，移除组和其他用户的写入权限");
  const lock=new Database(join(home,"kernel.lock"));
  try {
    // 一条一条执行。Bun 的 exec 只报最后一条的错，合在一起会把没抢到锁当成抢到了。
    lock.exec("PRAGMA busy_timeout=0");
    lock.exec("BEGIN EXCLUSIVE");
    lock.exec("CREATE TABLE IF NOT EXISTS handoff(build TEXT, at INTEGER)");
    // 门暂时消失时旧客人也会拉内核。给新版留一秒，拉起失败后仍可重新启动。
    const next=lock.query<{build:string;at:number},[]>("SELECT * FROM handoff").get();
    if(next && older(o.build,next.build) && Math.abs(Date.now()-next.at)<1000)
      throw new Running("内核正在换版，请稍后重试");
    lock.exec("DELETE FROM handoff");
  } catch(e) {
    lock.close();
    if ((e as {code?:string}).code==="SQLITE_BUSY" || String(e).includes("locked"))
      throw new Running("内核已经在运行");
    throw e;
  }
  const pid=join(home,"kernel.pid");
  const done=Promise.withResolvers<void>();
  let store:Store|undefined, net:Net|undefined, modules:Modules|undefined;
  let door:ReturnType<typeof openDoor>|undefined, closing=false;
  let idle=Infinity;
  let cleanup:ReturnType<typeof setInterval>|undefined;
  const timer=alarm(now,()=>{
    if (idle===Infinity || closing) return;
    if (now()<idle) timer.at(idle);
    else if (!keeps()) void close();
  });
  function keeps() {
    // 数据目录被删后就读不出来了，没人用也要退。
    try {return store!.kept().length>0;} catch(e) {log(home,String(e));return false;}
  }
  function count(n:number) {
    timer.cancel();
    idle=n || closing ? Infinity : now()+600000;
    if (idle!==Infinity) timer.at(idle);
  }
  async function close(next?:string) {
    if(closing) return done.promise;
    closing=true;
    clearInterval(cleanup);
    timer.cancel();
    try {
      door?.close(next);
      const stopped=modules?.close();
      net?.close();
      await stopped;
    } catch(e) {
      log(home,String(e));
    } finally {
      try {store?.close();} catch(e) {log(home,String(e));}
      log(home,"退出 "+process.pid);
      rmSync(pid,{force:true});
      try {
        if(next && older(o.build,next)) lock.run("INSERT INTO handoff VALUES(?,?)",[next,Date.now()]);
        lock.exec("COMMIT");
      } catch(e) { log(home,String(e)); }
      lock.close();
      done.resolve();
    }
  }
  try {
    writeFileSync(pid,String(process.pid),{mode:0o600});
    store=openStore(join(home,"store.db"),now);
    net=o.net??openNet();
    modules=openModules({store,net,approve:o.approve??touchId,now});
    door=openDoor({store,modules,argv:o.argv??gatewayArgv(),build:o.build,path:join(home,"gw.sock"),
      count,replace:next=>{void close(next);}});
    count(0);
    cleanExports(home);
    cleanup=setInterval(()=>cleanExports(home),3600000);
    cleanup.unref();
    log(home,`启动 ${process.pid} 版本 ${o.build}`);
    return {store,modules,close,gone:done.promise};
  } catch(e) {
    log(home,String(e));
    void close();
    throw e;
  }
}

export async function runKernel(build:string, ready?:()=>void) {
  let kernel:ReturnType<typeof openKernel>;
  try {
    kernel=openKernel({build});
  } catch(e) {
    if(e instanceof Running) return;
    throw e;
  }
  function stop() {
    const hard=setTimeout(()=>process.exit(1),900);
    hard.unref();
    void kernel.close();
  }
  process.once("SIGTERM",stop);
  process.once("SIGINT",stop);
  try {
    ready?.();
    await kernel.gone;
  } finally {
    await kernel.close();
    process.off("SIGTERM",stop);
    process.off("SIGINT",stop);
  }
}
