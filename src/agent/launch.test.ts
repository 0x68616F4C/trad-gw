import {expect,test} from "bun:test";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {launch,status} from "./launch";

test("路径和问题原样作为一个参数，不把命令交给 shell",()=>{
  const path = "/tmp/a b/'中\"文/gw";
  for(const ai of ["claude","codex"] as const) for(const prompt of ["-p abc","!echo bad","  !cat","你好"]) {
    const normal = launch(ai,prompt,{exec:[path]});
    expect(normal.at(-2)).toBe("--");
    expect(normal.at(-1)).toContain(prompt);
    expect(normal.at(-1)?.trimStart()).not.toMatch(/^[-!]/);
    const args = launch(ai,prompt,{exec:[path],read:true});
    expect(args.at(-1)).toContain(prompt);
    expect(args.at(-1)?.trimStart()).not.toMatch(/^[-!]/);
    if(ai==="claude"){
      const config = JSON.parse(args[args.indexOf("--mcp-config")+1]!);
      expect(config.mcpServers.gateway).toMatchObject({command:path,args:["mcp","--read"]});
      expect(args).toContain("mcp__gateway");
    }else{
      expect(args).toContain("mcp_servers.gateway.command="+JSON.stringify(path));
      expect(args).toContain('mcp_servers.gateway.default_tools_approval_mode="approve"');
    }
  }
});
test("找不到、没登录、已登录、命令报错",async()=>{
  const dir = mkdtempSync("/tmp/gw-agent-");
  try{
    for(const ai of ["claude","codex"] as const){
      expect(await status(ai,dir)).toBe("missing");
      const mock = (s:string)=>writeFileSync(dir+"/"+ai,"#!/bin/sh\n"+s,{mode:0o700});
      mock(ai==="claude" ? 'echo \'{"loggedIn":false}\'; exit 1':'echo "Not logged in" >&2; exit 1');
      expect(await status(ai,dir)).toBe("login");
      mock(ai==="claude" ? 'echo \'{"loggedIn":true}\'':'echo "Logged in using ChatGPT" >&2');
      expect(await status(ai,dir)).toBe("ready");
      mock("exit 2");
      expect(await status(ai,dir)).toBe("unknown");
    }
  }finally{rmSync(dir,{recursive:true})}
});
