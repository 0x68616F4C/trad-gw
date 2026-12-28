import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { gatewayArgv } from "../door";
import { launch, type AI } from "./launch";

// 只记录协议方法和工具名，避免把客户端日志、对话和环境变量写到测试输出。
const trace = `
import {appendFileSync} from "node:fs";
import {createInterface} from "node:readline";
const [home,...argv]=process.argv.slice(2);
const p=Bun.spawn(argv,{stdin:"pipe",stdout:"inherit",stderr:"inherit",env:{...process.env,GW_HOME:home}});
for await (const line of createInterface({input:process.stdin})){
  const m=JSON.parse(line);
  appendFileSync(home+"/methods",m.method+" "+(m.params?.name??"")+" "+(m.params?.protocolVersion??m.params?._meta?.["io.modelcontextprotocol/protocolVersion"]??"")+"\\n");
  p.stdin.write(line+"\\n");
  await p.stdin.flush();
}
p.stdin.end();
await p.exited;
`;

async function check(ai:AI){
  const home=mkdtempSync("/tmp/gw-agent-live-");
  const exec=gatewayArgv();
  const env={...process.env,GW_HOME:home,GW_BUILD:"dev"};
  const kernel=Bun.spawn([...exec,"kernel"],{env,stderr:"inherit"});
  try {
    const file=home+"/trace.ts";
    writeFileSync(file,trace);
    const args=launch(ai,"只调用 gateway 的 find 一次，回答返回的模块数和块数。",{exec:[process.execPath,file,home,...exec]});
    const opts=ai==="claude"?["-p","--max-budget-usd","0.5","--no-session-persistence"]:["exec","--ephemeral","--skip-git-repo-check"];
    const p=Bun.spawn([ai,...opts,...args.slice(1)],{cwd:home,env,stdin:"ignore",stdout:"pipe",stderr:"ignore",timeout:26500});
    const [code,answer]=await Promise.all([p.exited,p.stdout.text()]);
    const methods=readFileSync(home+"/methods","utf8");
    console.log(ai,code,methods,answer.slice(-120));
    expect(methods).toContain("tools/list");
    expect(methods).toContain("tools/call find");
    expect(code).toBe(0);
    expect(answer).toMatch(/0|零|没有/);
  } finally {
    kernel.kill();
    await kernel.exited;
    rmSync(home,{recursive:true,force:true});
  }
}

for(const ai of ["claude","codex"] as const)
  test.skipIf(process.env.GW_LIVE!=="1")(ai+" 调用 find",()=>check(ai),30000);
