import { connect, row, type Client, type Row } from "../door";
import { instructions } from "./prompts";
import { call, tools, type Context } from "./tools";

const modern="2026-07-28", legacy="2025-06-18";
const supported=[modern,legacy];
const serverInfo={name:"gateway",version:"1"};
const info={capabilities:{tools:{}},instructions};
const cache={ttlMs:0,cacheScope:"private"};

export async function rpc(line:string, ctx:Context) {
  let id:string|number|null=null;
  const fail=(code:number,message:string,data?:unknown)=>({jsonrpc:"2.0",id,error:{code,message,data}});
  let value:unknown;
  try {value=JSON.parse(line)} catch {return fail(-32700,"请每行发送一个完整 JSON 对象")}
  let msg:Row;
  try {msg=row(value)} catch {return fail(-32600,"请发送 JSON-RPC 2.0 对象")}
  if(msg.jsonrpc!=="2.0" || typeof msg.method!=="string") return fail(-32600,"请写 jsonrpc 2.0 和 method");
  if(!("id" in msg)) return;
  if(typeof msg.id!=="string" && !(typeof msg.id==="number" && Number.isSafeInteger(msg.id)))
    return fail(-32600,"id 请用字符串或整数");
  id=msg.id;
  let p:Row, version:unknown;
  try {
    p=msg.params===undefined?{}:row(msg.params);
    if(p._meta!==undefined) version=row(p._meta)["io.modelcontextprotocol/protocolVersion"];
  } catch {return fail(-32602,"params 和 _meta 请填对象")}
  if(version!==undefined && version!==legacy && version!==modern)
    return fail(-32022,"请改用支持的协议版本",{supported,requested:version});
  const current=version===modern || msg.method==="server/discover";
  const ok=(result:object)=>({jsonrpc:"2.0",id,result:current?{resultType:"complete",_meta:{"io.modelcontextprotocol/serverInfo":serverInfo},...result}:result});
  const available=ctx.read?tools.filter(t=>t.annotations.readOnlyHint):tools;
  switch(msg.method){
    case "initialize": return ok({...info,serverInfo,protocolVersion:p.protocolVersion===modern?modern:legacy});
    case "server/discover": return ok({...info,...cache,supportedVersions:supported});
    case "ping": return ok({});
    case "tools/list": return ok(current ? {...cache,tools:available} : {tools:available});
    case "tools/call":
      if(typeof p.name!=="string" || !available.some(t=>t.name===p.name))
        return fail(-32602,"请从 tools/list 选可用的 name");
      return ok(await call(p.name,p.arguments===undefined?{}:p.arguments,ctx));
    default: return fail(-32601,"请用 tools/list 列工具或 tools/call 调用");
  }
}

export async function mcp(args:string[], build:string, where?:string) {
  if(args.length && (args.length!==1 || args[0]!=="--read")) throw Error("请用 gw mcp 或 gw mcp --read");
  const read=args.length===1;
  let client:Promise<Client>|undefined;
  let connectedBuild=build;
  const ctx:Context={read,where,ask:async req=>{
    client??=connect({as:"agent",build,where,read}).catch(e=>{client=undefined; throw e});
    const door=await client;
    if(door.connected) connectedBuild=door.build;
    try { return await door.call(req) }
    catch(e) {
      if(door.build!==connectedBuild) throw Error("内核正在换版");
      throw e;
    }
  }};
  const pending=new Set<Promise<void>>();
  const decoder=new TextDecoder();
  let part="",overflow=false;
  try {
    for await(const chunk of Bun.stdin.stream()){
      const lines=decoder.decode(chunk,{stream:true}).split("\n");
      for(let i=0;i<lines.length;i++){
        if(!overflow) part+=lines[i];
        if(part.length>1024**2){part="";overflow=true}
        if(i===lines.length-1) break;
        const line=part;
        part="";
        if(!line.trim() && !overflow) continue;
        overflow=false;
        // 门每连接最多接受 64 个并发请求，慢读时也要给标准输出排空的机会。
        if(pending.size>=64) await Promise.race(pending);
        const task=rpc(line,ctx).then(async r=>{
          if(r && !process.stdout.write(JSON.stringify(r)+"\n"))
            await new Promise<void>(resolve=>process.stdout.once("drain",resolve));
        }).finally(()=>pending.delete(task));
        pending.add(task);
      }
    }
    await Promise.all(pending);
  } finally { (await client?.catch(()=>undefined))?.close() }
}
