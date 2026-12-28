import {Database} from "bun:sqlite";
import {chmodSync,copyFileSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readdirSync,rmSync,statSync} from "node:fs";
import {basename,dirname,join} from "node:path";
import {format,schema} from "./schema";

export class CopyError extends Error {}

export function copyStore(home:string,file:string,restore:boolean){
  const dbFile=join(home,"store.db");
  const target=restore?dbFile:file;
  if(restore){
    if(!statSync(file,{throwIfNoEntry:false}))throw new CopyError("找不到这个备份文件，请核对路径后重试");
    mkdirSync(home,{recursive:true,mode:0o700});
    if(!lstatSync(home).isDirectory()||readdirSync(home).length)
      throw new CopyError("数据目录不是空文件夹。请用 GW_HOME=新目录 gw restore 备份文件，原数据不会改动");
  }else if(lstatSync(target,{throwIfNoEntry:false}))throw new CopyError("备份文件已存在，请换一个文件名");
  // 在目标盘上完成快照和检查，再一次性放到位，不能覆盖同时创建的库。
  const dir=mkdtempSync(join(dirname(target),".gw-"));
  const tmp=join(dir,"copy.db");
  try{
    if(restore){
      copyFileSync(file,tmp);
      const db=new Database(tmp,{readonly:true});
      try{
        const tables=new Set(db.query<{name:string},[]>("SELECT name FROM sqlite_master WHERE type='table'").all().map(t=>t.name));
        if(db.query("PRAGMA user_version").values()[0]?.[0]!==format ||
          [...schema.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].some(m=>!tables.has(m[1]!)) ||
          db.query("PRAGMA quick_check").values()[0]?.[0]!=="ok")
          throw new CopyError("请选用当前网关生成的完整备份");
      }finally{db.close()}
      if(readdirSync(home).some(name=>name!==basename(dir)))
        throw new CopyError("数据目录已被占用，请换一个空的 GW_HOME");
    }else{
      const db=new Database(dbFile,{readonly:true});
      try{
        db.run("PRAGMA busy_timeout=2000");
        db.run("VACUUM INTO ?",[tmp]);
      }finally{db.close()}
    }
    chmodSync(tmp,0o600);
    linkSync(tmp,target);
    return target;
  }finally{rmSync(dir,{recursive:true,force:true})}
}
