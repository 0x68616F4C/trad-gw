import { test, expect } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { openBox } from "./index";
import { args } from "./fixture";

test("独立沙箱进程不能读诱饵、连接临时门或本机服务",async()=>{
  const dir=realpathSync(mkdtempSync("/tmp/gw-isolation-"));
  const unix=dir+"/gw.sock", file=dir+"/bait";
  let hits=0;
  const fetch=()=>{hits++;return new Response("test")};
  const socket=Bun.serve({unix,fetch}),site=Bun.serve({hostname:"127.0.0.1",port:0,fetch});
  try {
    writeFileSync(file,"test");
    const code=`for await(const chunk of Bun.stdin.stream()){
      const {id}=JSON.parse(new TextDecoder().decode(chunk));
      const checks=await Promise.allSettled([
        Bun.file("${file}").text(),
        fetch("http://localhost/",{unix:"${unix}",signal:AbortSignal.timeout(500)}),
        fetch("${site.url}",{signal:AbortSignal.timeout(500)})
      ]);
      console.log(JSON.stringify({id,result:[Object.keys(process.env),checks.map(x=>x.status)]}));
    }`;
    const box=await openBox({exec:[process.execPath,"-e",code],reads:[]});
    try { expect(await box.calc(args)).toEqual([[],Array(3).fill("rejected")]);expect(hits).toBe(0) }
    finally {await box.close()}
  } finally {socket.stop(true);site.stop(true);rmSync(dir,{recursive:true,force:true})}
});

test("无人在读时，退出输出协议的进程也要回收",async()=>{
  const box=await openBox({exec:[process.execPath,"-e",`
    require("node:fs").closeSync(1);
    setInterval(()=>{},1000);
  `],reads:[]});
  try {
    expect(await Promise.race([box.gone,Bun.sleep(500).then(()=>"仍在运行")])).toContain("输出");
  } finally {await box.close()}
});

test("只向系统查询自身权限，不访问设备、共享内存或实际服务",async()=>{
  const code=`
    import {dlopen} from "bun:ffi";
    const {symbols:{sandbox_check}}=dlopen("/usr/lib/libsandbox.1.dylib",{
      sandbox_check:{args:["i32","cstring","i32"],returns:"i32"}
    });
    for await(const bytes of Bun.stdin.stream()){
      const {id}=JSON.parse(new TextDecoder().decode(bytes));
      const allowed=["process-fork","mach-lookup","mach-register","ipc-posix-shm-write-data",
        "ipc-posix-shm-write-create","ipc-sysv-shm","network-outbound","user-preference-write",
        "file-write-data"].map(op=>sandbox_check(process.pid,Buffer.from(op+"\\0"),0));
      console.log(JSON.stringify({id,result:allowed}));
    }`;
  const box=await openBox({exec:[process.execPath,"-e",code],reads:[]});
  try {expect(await box.calc(args)).toEqual(Array(9).fill(1))}
  finally {await box.close()}
});

test("原生沙箱拒绝进程表长度查询，允许 Bun 读取兼容页大小",async()=>{
  const code=`
    import {dlopen,ptr} from "bun:ffi";
    const {symbols:{sysctl,sysctlbyname}}=dlopen("/usr/lib/libSystem.B.dylib",{
      sysctl:{args:["ptr","u32","ptr","ptr","ptr","u64"],returns:"i32"},
      sysctlbyname:{args:["cstring","ptr","ptr","ptr","u64"],returns:"i32"}
    });
    for await(const bytes of Bun.stdin.stream()){
      const {id}=JSON.parse(new TextDecoder().decode(bytes));
      const size=new BigUint64Array(1),all=new Int32Array([1,14,0]);
      const result=[sysctl(ptr(all),3,null,ptr(size),null,0),
        sysctlbyname(Buffer.from("hw.pagesize_compat\\0"),null,ptr(size),null,0)];
      console.log(JSON.stringify({id,result}));
    }`;
  const box=await openBox({exec:[process.execPath,"-e",code],reads:[]});
  try {expect(await box.calc(args)).toEqual([-1,0])}
  finally {await box.close()}
});
