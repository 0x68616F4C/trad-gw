import { expect,test } from "bun:test";
import { mkdtempSync,rmSync } from "node:fs";
import { fakeDesk, positionEnv } from "../desk";
import { connect, gatewayArgv, type Client } from "../door";
import { openKernel } from "../kernel";

test("旧版 stdio 接真门，断行、写入、只读重查、结束时丢弃半行",async()=>{
  const home=mkdtempSync("/tmp/gw-agent-door-");
  // 多次启动的 MCP 代表同一会话，不能依靠运行测试的终端碰巧提供位置。
  const env={...process.env,GW_HOME:home,GW_BUILD:"agent",TZ:"Asia/Kuala_Lumpur",
    [positionEnv[0]!]: "block:" + crypto.randomUUID()};
  const exec=gatewayArgv();
  // 在本进程起内核，免得它自动起的界面接法和测试的假接法抢位置。
  const kernel=openKernel({home,build:"agent"});
  let desk:Client|undefined;
  const name="sample", params={period:"1m"};
  const feed={module:name,output:"k",params};
  const manifest={name,title:"样本",about:"测试",goes:{http:[],socket:[]},
    gives:{k:{kind:"candle@1",unit:"美元",params:{period:["1m"]},try:params}}};
  const code=`return {history({from,to,now}){
    const rows=[];
    for(let at=Math.ceil(from/60000)*60000;at<to && at+60000<=now;at+=60000)
      rows.push({at,known:at+60000,v:{open:1,high:2,low:1,close:1.75,volume:0}});
    return rows;
  }}`;
  const req=(method:string,params:unknown)=>JSON.stringify({jsonrpc:"2.0",method,id:1,params})+"\n";
  const tool=(name:string,args:unknown)=>req("tools/call",{name,arguments:args});
  async function run(line:string,read=false){
    const p=Bun.spawn([...exec,"mcp",...read?["--read"]:[]],{env,stdin:"pipe",stdout:"pipe",stderr:"inherit",timeout:4000});
    p.stdin.write(line.slice(0,10));
    await p.stdin.flush();
    await Bun.sleep(5);
    p.stdin.write(line.slice(10)+'{"jsonrpc":');
    p.stdin.end();
    const [code,out]=await Promise.all([p.exited,p.stdout.text()]);
    expect(code).toBe(0);
    return JSON.parse(out);
  }
  try {
    desk=await connect({as:"desk",build:"agent"},{home,desk:{...fakeDesk(),async open(){return "test"}}});
    const protocolVersion="2025-06-18";
    expect((await run(req("initialize",{protocolVersion}))).result.protocolVersion).toBe(protocolVersion);
    const write=tool("write",{name,manifest,code});
    expect((await run(write)).result.content[0].text).toContain("已上线");
    expect((await run(write,true)).error.code).toBe(-32602);
    expect((await run(tool("find",{}),true)).result.content[0].text).toContain("样本");
    const query=await run(tool("query",{feed,from:"2026-01-01T00:00Z",to:"2026-01-01T00:02Z"}),true);
    expect(query.result.content[0].text).toContain("08:00:00+08:00");
    expect(query.result.content[0].text).toContain("1.75");
    expect(query.result.content[0].text).toContain("2 条");
    const use=async(name:string,args:unknown)=>{
      const {result}=await run(tool(name,args));
      expect(result.isError).toBeFalse();
      return result.content[0].text as string;
    };
    const every = await use("query",{feed,from:"2026-01-01T00:00Z",to:"2026-01-04T11:21Z"});
    expect(every).toContain("5001 条");
    const csv = await Bun.file(every.match(/\/tmp\/[^\n]+?\.csv/)![0]).text();
    expect(csv.trim().split("\n")).toHaveLength(5002);
    expect(await use("draft",{name})).toContain(code);
    expect(await use("guide",{topic:"show"})).toContain("table");
    const menu={block:"table",title:"成交量",feed};
    expect(await use("show",{menu})).toContain("块 1");
    expect(await use("find",{})).toContain("成交量");
    const at=Date.parse("2026-01-01T00:00Z");
    for (const [known,close] of [[90000,1.81],[61000,1.63]] as const)
      kernel.store.add(feed,1,[{at,known:at+known,v:{open:1,high:2,low:1,close,volume:0}}]);
    const saved=await use("query",{feed,from:"2026-01-01T00:00Z",to:"2026-01-01T00:01Z",save:true});
    const lines=(await Bun.file(saved.match(/\/tmp\/[^\n]+?\.csv/)![0]).text()).trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(",1.63,");
    await desk.call({do:"seen",where:"test",here:false, visible: false});
    expect(await use("show",{block:"1",menu})).toContain("菜单已换，但这块现在不在窗口里");
    expect(await use("mark",{feed,at:"2026-01-01T00:00Z",text:"收 {close}"})).toContain("已标记");
    expect(await use("switch",{feed,on:true})).toContain("一直收");
    expect(await use("find",{})).toContain("一直收");
    expect(await use("switch",{feed,on:false})).toContain("看的时候收");
    expect(await use("show",{block:"1",menu:null})).toContain("移除");
    expect(await use("find",{})).not.toContain("成交量");
    const invalid={name,title:"测试",why:"测试",hosts:["localhost"]};
    expect((await run(tool("propose",invalid))).result.isError).toBeTrue();
  } finally {
    desk?.close();
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
},9000);

test("真客户端收到换版通知和握手错误时给不同指引",async()=>{
  for(const restart of [true,false]) {
    const home=mkdtempSync("/tmp/gw-agent-link-");
    const server=Bun.listen({
      unix:home+"/gw.sock",
      socket:{data(peer,chunk){
        if(!restart) return void peer.end('{"err":"3 秒内未连上内核"}\n');
        if(chunk.toString().includes('"hello"')) peer.write('{"do":"welcome","build":"agent"}\n');
        else peer.end('{"do":"restart","build":"new"}\n');
      }},
    });
    try {
      const p=Bun.spawn([...gatewayArgv(),"mcp"],{
        env:{...process.env,GW_HOME:home,GW_BUILD:"agent"},stdin:"pipe",stdout:"pipe",timeout:4000,
      });
      p.stdin.write('{"jsonrpc":"2.0","method":"tools/call","params":{"name":"find"},"id":1}\n');
      p.stdin.end();
      const [code,out]=await Promise.all([p.exited,p.stdout.text()]);
      expect(code).toBe(0);
      const r=JSON.parse(out).result;
      expect(r.isError).toBeTrue();
      expect(r.content[0].text).toContain(restart?"正在换版，请等待":"网关连接中断，请停止");
    } finally {
      server.stop(true);
      rmSync(home,{recursive:true,force:true});
    }
  }
},9000);
