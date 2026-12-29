import {expect,test} from "bun:test";
import {chmodSync,existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {connect,lines,type Row} from "../door";
import {openKernel} from "../kernel";
import {fakeDesk} from "../desk";
import {login} from "./login";
import {recovery} from "../desk/rex/resume";

test("空 PATH 启动，登录脚本的杂音不进协议，慢脚本不挡查询，窗口服务也能找到程序",async()=>{
  const home=mkdtempSync("/tmp/gw-path-");
  const script=(name:string,s:string)=>writeFileSync(home+"/"+name,"#!/bin/sh\n"+s,{mode:0o700});
  script("shell",`echo noise; /bin/sleep .45; PATH='${home}:/usr/bin:/bin'; export PATH; eval "$2"; echo tail`);
  script("codex","echo 'Logged in'");
  script("rex",`echo "$*" >> "${home}/calls"; echo '{"sessions":[]}'`);
  const p=Bun.spawn([process.execPath,import.meta.dir+"/main.ts","link"],{
    stdin:"pipe",stdout:"pipe",stderr:"pipe",env:{HOME:home,GW_HOME:home,PATH:"",SHELL:home+"/shell"}});
  const pid=home+"/kernel.pid";
  try{
    p.stdin.write('oops\n{"do":"open","id":1}\n{"do":"host","id":2}\n{"do":"find","id":3}\n{"do":"ais","id":4}\n');
    await p.stdin.flush();
    const rows:Row[]=[];
    const parse=lines(1024**2,x=>rows.push(x));
    for await(const chunk of p.stdout){
      parse(Buffer.from(chunk));
      if(rows.length>=5)break;
    }
    expect(rows[0]?.err).toBeString();
    expect(rows[1]?.err).toBeString();
    expect(rows[2]?.ok).toMatchObject({blocks:[]});
    expect(rows.find(x=>x.id===2)?.ok).toMatchObject({rex:true});
    expect(rows.find(x=>x.id===4)?.ok).toContainEqual(expect.objectContaining({path:home+"/codex",help:""}));
    for(let i=0;i<100&&!readFileSync(home+"/calls","utf8").includes("events");i++)await Bun.sleep(10);
    expect(readFileSync(home+"/calls","utf8")).toContain("events");
    p.stdin.end();
    expect(await p.exited).toBe(0);
  }finally{
    p.kill();await p.exited;
    if(existsSync(pid))process.kill(Number(readFileSync(pid,"utf8")),"SIGTERM");
    for(let i=0;i<100&&existsSync(pid);i++)await Bun.sleep(10);
    rmSync(home,{recursive:true,force:true});
  }
});


test("登录用另一份 gw 也算开启，Rex 恢复只认当前这份，都能更新或原样关闭",()=>{
  const dir=mkdtempSync("/tmp/gw-two-"),file=dir+"/init.lua",old=dir+'/a & "b"',current=dir+"/new";
  try{
    for(const path of [old,current])writeFileSync(path,"#!/bin/sh\n",{mode:0o700});
    const a=login(dir,dir,[old]),b=login(dir,dir,[current]);
    const first=recovery(old,file,()=>{}),second=recovery(current,file,()=>{});
    a.set(true);first.set(true);
    expect(b.state()).toBe("on");
    // Rex 只恢复规则里写明的那份，另一份不能显示成已开启。
    expect(second.state()).toBeFalse();
    chmodSync(old,0o600);
    expect(b.state()).toBe("moved");
    b.set(true);second.set(true);
    expect(readFileSync(file,"utf8")).toContain(current);
    expect(a.state()).toBe("on");
    first.set(false);
    expect(existsSync(file)).toBeFalse();
    writeFileSync(file,"-- 原文");
    first.set(true);second.set(false);
    expect(readFileSync(file,"utf8")).toBe("-- 原文");
  }finally{rmSync(dir,{recursive:true,force:true})}
});

test("桌面拒绝越权和坏参数，批准、取消、退出、检查失败都分别结束",async()=>{
  const home=mkdtempSync("/tmp/gw-add-"),build="dev";
  for(const [name,line] of Object.entries({shell:'eval "$2"',codex:"echo 'Logged in'",rex:`echo '{"sessions":[]}'`}))
    writeFileSync(home+"/"+name,"#!/bin/sh\n"+line,{mode:0o700});
  let count=0;
  const gate=Promise.withResolvers<"no">();
  const k=openKernel({home,build,approve:async()=>++count===1?gate.promise:count===2?"no":"yes",
    net:{async http(){throw Error("测试断开")},join(){throw Error("测试断开")},close(){}}});
  const d=await connect({as:"desk",build},{home,desk:{...fakeDesk(),async open(){return "退出"}}});
  const p=Bun.spawn([process.execPath,import.meta.dir+"/main.ts","link"],{
    stdin:"pipe",stdout:"pipe",stderr:"inherit",env:{HOME:home,GW_HOME:home,PATH:home,SHELL:home+"/shell"}});
  const messages:Row[]=[];
  const parse=lines(1024**2,x=>messages.push(x));
  const read=(async()=>{for await(const data of p.stdout)parse(Buffer.from(data))})();
  const send=(id:number,op:string,args={})=>{p.stdin.write(JSON.stringify({id,do:op,...args})+"\n");void p.stdin.flush()};
  async function wait(f:(x:Row)=>boolean){
    for(let i=0;i<200;i++){
      const msg=messages.find(f);
      if(msg)return msg;
      await Bun.sleep(10);
    }
    throw Error(JSON.stringify(messages));
  }
  try{
    ["open","query","write","propose","show","hello","forget","switch","add"].forEach((op,i)=>send(i,op));
    for(let i=0;i<9;i++)expect((await wait(x=>x.id===i)).err).toBeString();
    const args={market:"okx",coin:"BTC",period:"1h",ai:null};
    send(10,"add",args);
    expect((await wait(x=>x.at==="approve")).say).toContain("www.okx.com");
    send(11,"cancel");
    expect((await wait(x=>x.id===11)).ok).toBeTrue();
    expect((await wait(x=>x.id===10)).err).toContain("停止等待");
    gate.resolve("no");
    send(12,"add",args);
    expect((await wait(x=>x.id===12)).err).toContain("没有同意");
    send(13,"add",{...args,ai:"codex"});
    expect((await wait(x=>x.id===13)).err).toContain("退出");
    send(14,"add",args);
    expect((await wait(x=>x.id===14)).err).toContain("第 1 版");
    expect(messages.some(x=>x.at==="check")).toBeTrue();
  }finally{
    gate.resolve("no");p.stdin.end();await p.exited;await read;
    d.close();await k.close();rmSync(home,{recursive:true,force:true});
  }
},8000);
