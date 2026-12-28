import { Database } from "bun:sqlite";
import { appendFileSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gatewayHome, gatewayArgv } from "../door";
import { openNet, type Net } from "../net";
import { openStore, type Store } from "../store";
import { touchId } from "../touchid";
import { openModules, type Approver, type Modules } from "./modules";
import { openDoor } from "./door";
import { alarm } from "./source";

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

export class Running extends Error {}

export function openKernel(o:Options) {
  const home=gatewayHome(o.home), now=o.now??Date.now;
  mkdirSync(home,{recursive:true,mode:0o700});
  const dir=lstatSync(home);
  if(!dir.isDirectory() || dir.uid!==process.getuid?.() || (dir.mode&0o022))
    throw Error("请将 GW_HOME 设为自己的目录，移除组和其他用户的写入权限");
  const lock=new Database(join(home,"kernel.lock"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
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
  const timer=alarm(now,()=>{
    if (idle===Infinity || closing) return;
    if (now()<idle) timer.at(idle);
    else if (!store!.kept().length) void close();
  });
  function count(n:number) {
    timer.cancel();
    idle=n || closing ? Infinity : now()+600000;
    if (idle!==Infinity) timer.at(idle);
  }
  async function close(next?:string) {
    if(closing) return done.promise;
    closing=true;
    timer.cancel();
    try {
      door?.close(next);
      const stopped=modules?.close();
      net?.close();
      await stopped;
    } catch(e) {
      log(home,String(e));
    } finally {
      store?.close();
      log(home,"退出 "+process.pid);
      rmSync(pid,{force:true});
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
