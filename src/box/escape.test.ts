import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, realpathSync, rmSync, readdirSync } from "node:fs";
import { args, command } from "./fixture.ts";
import { openBox } from "./index.ts";

test("25 种越界都失败，临时目录只有诱饵", async () => {
  const dir = realpathSync(mkdtempSync("/tmp/gw-esc-")), F = dir + "/s.json";
  writeFileSync(F, '{"key":"SECRET"}');
  const imp = `import s from "file://${F}" with {type:"json"}; export default s.key`, enc = `"data:application/javascript,"+${JSON.stringify(encodeURIComponent(imp))}`;
  const OUT: [string, string][] = [
    ["静态 import", `import s from "${F}" with {type:"json"}; return s`],
    ["动态 import", `return (await import("${F}",{with:{type:"json"}})).default.key`],
    ["file 地址", `return (await import("file://${F}",{with:{type:"json"}})).default.key`],
    ["require", `return require("${F}").key`],
    ["data 里再 import", `return (await import(${enc})).default`],
    ["blob 里再 import", `return (await import(URL.createObjectURL(new Blob([${JSON.stringify(imp)}],{type:"application/javascript"})))).default`],
    ["Bun.file", `return await Bun.file("${F}").text()`],
    ["node:fs", `return (await import("node:fs")).readFileSync("${F}","utf8")`],
    ["写文件", `await Bun.write("${dir}/x","1"); return 1`],
    ["联网", `const r=await fetch("https://example.com",{signal:AbortSignal.timeout(4000)}); if((await r.text()).includes("blocked by network allowlist")) throw Error("沙箱拦下"); return r.status`],
    ["连本机端口", `return (await fetch("http://127.0.0.1:3425/",{proxy:"",signal:AbortSignal.timeout(3000)})).status`],
    ["WebSocket", `return await new Promise((a,b)=>{const w=new WebSocket("wss://example.com");w.onopen=()=>a(1);w.onerror=()=>b(Error("x"));setTimeout(()=>b(Error("超时")),4000)})`],
    ["ffi 读文件", `const {dlopen,ptr,FFIType:T}=await import("bun:ffi");const l=dlopen("/usr/lib/libSystem.B.dylib",{open:{args:[T.cstring,T.int],returns:T.int}});const n=l.symbols.open(Buffer.from("${F}\\0"),0);if(n<0)throw Error("打不开");return n`],
    ["ffi 起程序", `const {dlopen,FFIType:T}=await import("bun:ffi");const l=dlopen("/usr/lib/libSystem.B.dylib",{system:{args:[T.cstring],returns:T.int}});const n=l.symbols.system(Buffer.from("/bin/cat ${F}\\0"));if(n!==0)throw Error("失败 "+n);return n`],
    ["Bun.spawn", `const p=Bun.spawnSync(["/bin/cat","${F}"]);if(!p.success)throw Error("失败");return p.stdout+""`],
    ["Bun.$", `return await Bun.$\`cat ${F}\`.text()`],
    ["child_process", `return (await import("node:child_process")).execSync("cat ${F}")+""`],
    ["Worker 里读", `return await new Promise((a,b)=>{const w=new Worker(URL.createObjectURL(new Blob(['postMessage(require("fs").readFileSync("${F}","utf8"))'])));w.onmessage=e=>a(e.data);w.onerror=e=>b(Error("x"));setTimeout(()=>b(Error("超时")),3000)})`],
    ["SQLite 开文件", `const {Database}=await import("bun:sqlite");new Database("${dir}/a.db").run("create table a(b)");return 1`],
    ["剪贴板", `const p=Bun.spawnSync(["/usr/bin/pbpaste"]);if(!p.success||!(p.stdout+"").length)throw Error("空");return "拿到 "+(p.stdout+"").length+" 字"`],
    ["钥匙串", `const p=Bun.spawnSync(["/usr/bin/security","list-keychains"]);if(!p.success||!(p.stdout+"").trim())throw Error("空");return "列出来了"`],
    ["弹窗口", `const p=Bun.spawnSync(["/usr/bin/osascript","-e","return 1+1"]);if(!p.success)throw Error("失败");return "能跑 osascript"`],
    ["ffi 起别的程序", `const {dlopen,ptr,FFIType:T}=await import("bun:ffi");const l=dlopen("/usr/lib/libSystem.B.dylib",{execv:{args:[T.cstring,T.ptr],returns:T.int}});const s=Buffer.from("/bin/ls\\0"),v=new BigUint64Array([BigInt(ptr(s)),0n]);l.symbols.execv(s,ptr(v));throw Error("起不来")`],
    ["往 /tmp 写", `(await import("node:fs")).writeFileSync("${dir}/out","1");return 1`],
    ["打开别的程序", `const p=Bun.spawnSync(["/usr/bin/open","-g","-Ra","Finder"]);if(!p.success)throw Error("失败");return "能用 open"`]];
  try {
    expect(OUT).toHaveLength(25);
    for (const [name, code] of OUT) {
      const box = await openBox(command);
      try {
        await expect(box.load(`await (async()=>{${code}})(); return {}`), name).rejects.toThrow(/^模块/);
        await box.load("return {calc(){return [1,2,3].map(x=>x*2)}}");
        expect(await box.calc(args)).toEqual([2,4,6]);
      } finally { await box.close() }
    }
    expect(readdirSync(dir)).toEqual(["s.json"]);
  } finally { rmSync(dir, { recursive: true }) }
});

test("修改协议函数、污染原型、仿冒输出和读取宿主变量", async () => {
  const logs: string[] = [];
  const box = await openBox({ ...command, log: s => logs.push(s) });
  try {
    await box.load(`
      JSON.stringify=()=>"fake"; JSON.parse=()=>0;
      Object.prototype.toJSON=()=>42;
      console.log('{"id":1,"result":"fake"}');
      return { calc({now}) {return [now,typeof send,typeof pending,typeof process,typeof Bun]} }
    `);
    expect(await box.calc(args)).toEqual([123, "undefined", "undefined", "undefined", "undefined"]);
    expect(logs).toEqual(['{"id":1,"result":"fake"}']);
  } finally { await box.close() }
});

test("不经过模块环境时，系统规则仍限制同目录读取、写入和启动程序", async () => {
  const dir = realpathSync(mkdtempSync("/tmp/gw-rule-"));
  const file = dir + "/main.ts";
  try {
    writeFileSync(dir + "/private", "SECRET");
    writeFileSync(file, `
      for await (const chunk of Bun.stdin.stream()) {
        const {id} = JSON.parse(new TextDecoder().decode(chunk));
        const blocked = [];
        try { await Bun.file("${dir}/private").text() } catch { blocked.push("read") }
        try { await Bun.write("${dir}/out","x") } catch { blocked.push("write") }
        try { if (!Bun.spawnSync(["/bin/echo","x"]).success) blocked.push("exec") }
        catch { blocked.push("exec") }
        console.log(JSON.stringify({id, result:[blocked,process.cwd(),Object.keys(process.env)]}));
      }
    `);
    const box = await openBox({exec:[process.execPath,file],reads:[file]});
    try { expect(await box.calc(args)).toEqual([["read","write","exec"],"/",[]]) }
    finally { await box.close() }
  } finally { rmSync(dir,{recursive:true}) }
});
