import { expect, test } from "bun:test";
import { rpc } from "./mcp";
import { baseline, instructions } from "./prompts";
import { call } from "./tools";

const modern = "2026-07-28";
const old = "2025-06-18";
const send = async (method:string, params:unknown={}, read=false) => {
  const line = JSON.stringify({jsonrpc:"2.0",id:0,method,params});
  return JSON.parse(JSON.stringify(await rpc(line,{read, ask:async()=>{throw Error("不应访问门")}})));
};
test("两代协议，通知不回，坏输入可恢复", async()=>{
  expect(baseline.length).toBeLessThanOrEqual(600);
  expect(instructions.length).toBeLessThanOrEqual(4096);
  // Codex 载入工具前只看得到第一行，何时该用网关必须写在这一行。
  expect(instructions.split("\n")[0]).toContain("都先用这里的工具");
  expect((await send("initialize",{protocolVersion:old})).result).toMatchObject({protocolVersion:old,instructions});
  const _meta = {"io.modelcontextprotocol/protocolVersion":modern};
  expect((await send("server/discover",{_meta})).result).toMatchObject({resultType:"complete",supportedVersions:[modern,old],instructions,ttlMs:0,cacheScope:"private",_meta:{"io.modelcontextprotocol/serverInfo":{name:"gateway"}}});
  expect((await send("tools/list",{_meta})).result).toMatchObject({resultType:"complete",cacheScope:"private",ttlMs:0});
  expect((await send("tools/call",{_meta,name:"guide",arguments:{topic:"show"}})).result.resultType).toBe("complete");
  expect((await send("ping",{_meta:{"io.modelcontextprotocol/protocolVersion":"bad"}})).error.code).toBe(-32022);
  expect((await send("ping")).id).toBe(0);
  expect((await send("unknown")).error.code).toBe(-32601);
  expect((await send("tools/call",null)).error.code).toBe(-32602);
  const ctx = {ask:async()=>{throw Error()}};
  expect(await rpc('{"jsonrpc":"2.0","method":"notifications/initialized"}',ctx)).toBeUndefined();
  expect(await rpc("{",ctx)).toMatchObject({error:{code:-32700}});
});
test("只读不可绕过",async()=>{
  expect((await send("tools/list")).result.tools).toHaveLength(9);
  const tools = (await send("tools/list",{},true)).result.tools;
  expect(tools.map((x:{name:string})=>x.name)).toEqual(["find","query","guide","draft"]);
  for(const x of tools) expect(x.annotations.readOnlyHint).toBeTrue();
  for(const name of ["write","propose","show","mark","switch","constructor"]) {
    const response = await send("tools/call",{name},true);
    expect(response.error.code).toBe(-32602);
  }
});
test("门不回答，40 秒提前返回，45 秒前结束",async()=>{
  const times:number[]=[];
  const answer = await call("write",{name:"m",code:"x",manifest:{}},{ask:()=>new Promise(()=>{}),
    delay:(fn,ms)=>{times.push(ms); return setTimeout(fn,1)}});
  expect(times[0]).toBe(40000);
  expect(answer.content[0]?.text).toContain("还在查，用 draft 看结果");
});
test("查询超时只提示缩短时段",async()=>{
  const r=await call("query",{feed:{module:"m",output:"k",params:{}}},{
    ask:()=>new Promise(()=>{}),delay:fn=>setTimeout(fn,1)});
  expect(r.content[0]!.text).toContain("缩短时段");
  expect(r.content[0]!.text).not.toContain("draft");
});

test("已连接后中断会自动重连，查询遇到内核超时提示缩短时段",async()=>{
  for(const [why,tip] of [["内核连接已断开","网关连接中断，正在自动重连"],["查询超时","缩短时段"]] as const){
    const r=await call("query",{feed:{module:"m",output:"k",params:{}}},{ask:async()=>{throw Error(why)}});
    expect(r.content[0]!.text).toContain(tip);
    expect(r.content[0]!.text).not.toContain("draft");
  }
});
