import {copyFileSync,existsSync,mkdirSync,mkdtempSync,renameSync,rmSync} from "node:fs"
import {resolve} from "node:path"
import config from "./nsh.json"

const root=resolve(import.meta.dir,".."), dist=resolve(root,"dist")
const nsh=Bun.which("nsh")
const version=nsh&&Bun.spawnSync([nsh,"--version"]).stdout.toString().trim()
if(!nsh||!version||!/^nsh 0\.11\.1(?:\s|$)/.test(version)){
  console.error(!nsh?"找不到 nsh，请检查 PATH。":"需要 NSH 0.11.1，当前为 "+(version||"未知版本")+"。")
  console.error("请按 README 的「桌面端」安装 NSH 0.11.1，用 nsh --version 确认版本后重试。")
  process.exit(1)
}
function run(cmd:string[]){
  if(!Bun.spawnSync(cmd,{cwd:root,stdio:["ignore","inherit","inherit"]}).success)
    throw Error("打包失败，请检查上面的输出后重试")
}
run([process.execPath,"build.ts"])
const tmp=mkdtempSync(dist+"/.desktop-"),name=config.name+".app",app=dist+"/"+name
const next=tmp+"/"+name,old=tmp+"/old.app"
try{
  mkdirSync(root+"/desktop/bin",{recursive:true})
  copyFileSync(dist+"/gw",tmp+"/gw")
  renameSync(tmp+"/gw",root+"/desktop/bin/gw")
  run([nsh,"package","desktop","--target","macos","--sign","-","--out",tmp])
  if(!existsSync(next))throw Error("没找到 "+name+"，请核对 nsh.json 里的应用名")
  // 在同一卷上换目录，不能往正在运行的签名包里写文件。
  if(existsSync(app))renameSync(app,old)
  try{renameSync(next,app)}catch(e){
    if(existsSync(old))renameSync(old,app)
    throw e
  }
  console.log(app)
}finally{
  if(existsSync(old)&&!existsSync(app))console.error("请从这里取回旧应用",old)
  else rmSync(tmp,{recursive:true,force:true})
}
