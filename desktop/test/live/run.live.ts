import {Database} from "bun:sqlite"
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from "node:fs"
import {resolve} from "node:path"
import {strict as assert} from "node:assert"
import {createInterface} from "node:readline"
import {Readable} from "node:stream"
import config from "../../nsh.json"
import {connect} from "../../../src/door"

if(process.env.GW_LIVE!=="1")process.exit(0)
const root=resolve(import.meta.dir,"../.."),gw=resolve(root,"../dist/gw")
const rex=Bun.which("rex"),nsh=Bun.which("nsh")
assert(rex&&nsh&&existsSync(gw),"请先安装 Rex、NSH 并打包网关")
const dir=mkdtempSync("/tmp/gw-deskpack-"),home=dir+"/gw",pid=home+"/kernel.pid"
const project=dir+"/desktop"
const env={HOME:dir,GW_HOME:home,REX_SERVER:"unix://"+dir+"/rex.sock",SHELL:dir+"/shell",
  XDG_CONFIG_HOME:dir+"/.config",PATH:dir+":/usr/bin:/bin",GW_LIVE:"1"}
const number=(file:string)=>Number(readFileSync(file,"utf8"))
function child(parent:number){
  const ids=Bun.spawnSync(["/usr/bin/pgrep","-P",String(parent)]).stdout.toString().trim()
  assert(/^\d+$/.test(ids),"请核对测试子进程")
  return Number(ids)
}
let server:Bun.Subprocess|undefined,kernel:Bun.Subprocess|undefined,ui:Bun.Subprocess|undefined
try{
  mkdirSync("/tmp/gw-desktop-shots",{recursive:true})
  symlinkSync(rex,dir+"/rex")
  writeFileSync(env.SHELL,'#!/bin/sh\nexport PATH="'+env.PATH+'"\neval "$2"\n',{mode:0o700})
  cpSync(root+"/src",project+"/src",{recursive:true})
  cpSync(root+"/../src/app/human.ts",dir+"/src/app/human.ts")
  cpSync(import.meta.dir+"/flow.tsx",project+"/flow.test.tsx")
  writeFileSync(project+"/nsh.json",JSON.stringify({...config,id:"local.gw.deskpacktest",assets:[],icon:undefined,
    capabilities:{fs:{read:[home]},windows:true,clipboard:true,process:{execute:[gw],env:Object.keys(env)}}}))
  server=Bun.spawn([rex,"server","run","--listen",env.REX_SERVER,"--state-dir",dir+"/state","--restore=false"],{env,stderr:"ignore"})
  kernel=Bun.spawn([process.execPath,import.meta.dir+"/kernel.live.ts",gw],{env,stdout:"inherit"})
  for(let i=0;i<100&&!existsSync(home+"/gw.sock");i++)await Bun.sleep(25)
  assert.equal(number(pid),kernel.pid)
  // 只给注入假批准的那一个内核发可能触发指纹的操作。
  writeFileSync(project+"/App.tsx",`
    import process from "process"
    import {readFile} from "fs/promises"
    import {Window} from "nsh/desktop"
    import {boot} from "./src/Shell"
    const env=${JSON.stringify(env)}
    for(const [k,v] of Object.entries(env))if(k!=="PATH"&&process.env[k]!==v)throw Error("测试环境未隔离："+k)
    boot((line,exit)=>{
      console.log("link-start")
      const p=process.spawn(${JSON.stringify(gw)},["link"],{lines:true,stdin:"pipe"}).on("stdout",line).on("exit",exit)
      return {kill:()=>p.kill(),write:s=>{
        const req=JSON.parse(s)
        if(!["add","start"].includes(req.do))return p.write(s)
        void readFile(env.GW_HOME+"/kernel.pid","utf8").then(id=>{
          if(Number(id)!==${kernel.pid})throw Error("测试内核已退出")
          p.write(s)
        }).catch(()=>line(JSON.stringify({id:req.id,err:"未确认测试内核，已取消"})))
      }}
    },async options=>env.GW_HOME+"/"+options.fileName,async()=>{
      const w=Window.get("main")
      w.hide();setTimeout(()=>w.show(),500)
    })`)
  const test=Bun.spawn([nsh,"test","--target","macos","--headless","flow.test.tsx"],
    {cwd:project,env:{...env,PATH:process.env.PATH},stdout:"pipe",stderr:"pipe",timeout:110000})
  ui=test
  let links=0
  async function listen(pipe:ReadableStream<Uint8Array>){
    for await(const line of createInterface({input:Readable.from(pipe)})){
      console.log(line)
      // 添加用内置行情，之后才提供两个只回答登录状态的替身。
      if(line.startsWith("12-saved ")){
        writeFileSync(dir+"/codex","#!/bin/sh\necho 'Logged in'\n",{mode:0o700})
        writeFileSync(dir+"/claude",`#!/bin/sh\necho '{"loggedIn":true}'\n`,{mode:0o700})
      }
      if(line==="link-start")links++
      if(line==="kill-kernel"){
        assert.equal(links,1,"gw link 不该中途重启")
        assert.equal(number(pid),kernel?.pid)
        kernel?.kill("SIGKILL")
      }
      if(line==="kill-link")process.kill(child(child(test.pid)),"SIGKILL")
    }
  }
  await Promise.all([listen(test.stdout),listen(test.stderr)])
  assert.equal(await test.exited,0)
  const backup=readdirSync(home).find(f=>f.startsWith("行情备份-")&&f.endsWith(".db"))
  assert(backup)
  const db=new Database(home+"/"+backup,{readonly:true})
  try{
    const count=db.query<{n:number},[]>("SELECT count(*) n FROM fact").get()
    assert(count&&count.n>0,"备份里没有行情")
    console.log("备份行情条数",count.n)
  }finally{db.close()}
  assert(number(pid)!==kernel.pid)
  process.kill(number(pid),0)
  const c=await connect({as:"start",build:"1000000000000-test"},{home,argv:["/usr/bin/false"]})
  try{
    const {blocks,modules}=await c.call({do:"find"})
    assert.equal(modules[0]?.n,1)
    assert.equal(await c.call({do:"setting",key:"ai"}),"codex")
    assert.equal(await c.call({do:"setting",key:"colors"}),"green")
    const settings=await c.call({do:"settings"})
    assert(!settings.kept.length&&!settings.permits.some(p=>p.host==="www.okx.com"))
    assert(!modules[0]?.live&&blocks[0]?.here&&blocks[0]?.where)
    const b=blocks[0].where
    const result=Bun.spawnSync([rex,"--autostart=false","block","call","-s",b,"-b",b,"process"],{env})
    assert(result.success&&JSON.parse(result.stdout.toString()).last_exit===null)
    console.log("界面关闭后内核和图仍在",number(pid),b)
  }finally{c.close()}
}finally{
  ui?.kill();await ui?.exited
  server?.kill();await server?.exited
  kernel?.kill();await kernel?.exited
  if(existsSync(pid)&&number(pid)>1&&number(pid)!==kernel?.pid){
    try{process.kill(number(pid),"SIGTERM")}catch{}
    for(let i=0;i<100&&existsSync(pid);i++)await Bun.sleep(20)
  }
  rmSync(dir,{recursive:true,force:true})
}
