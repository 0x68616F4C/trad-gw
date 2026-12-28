// 测试里的 AI 只从启动命令拿到网关入口，走标准输入输出。
import {row,word} from "../door";
import example from "../../test/fake/manifest.json";

const args=process.argv.slice(2);
function setting(key:string):unknown{
  const prefix="mcp_servers.gateway."+key+"=";
  return JSON.parse(args.find(s=>s.startsWith(prefix))!.slice(prefix.length));
}
const cmd=setting("command"),argv=setting("args");
if(typeof cmd!=="string"||!Array.isArray(argv)||!argv.every(s=>typeof s==="string"))throw Error("请检查启动命令");
const p=Bun.spawn([cmd,...argv],{stdin:"pipe",stdout:"pipe",stderr:"inherit"});
const reader=p.stdout.pipeThrough(new TextDecoderStream()).getReader();
let id=0;
async function tool(name:string,params:object){
  p.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name,arguments:params}})+"\n");
  await p.stdin.flush();
  let line="";
  while(!line.endsWith("\n")){
    const {done,value}=await reader.read();
    if(done)throw Error("请检查 MCP 的输出");
    line+=value;
  }
  const result=row(row(JSON.parse(line)).result);
  if(!Array.isArray(result.content))throw Error("请检查 MCP 返回的内容");
  const text=word(row(result.content[0]).text,"text",1024**2);
  if(result.isError)throw Error(text);
  return String(text);
}
try{
  const words=args.at(-1)!;
  if(!words.includes("ETH-USDT")||!words.includes("均线"))throw Error("请检查币种和修改后的话");
  const dir=import.meta.dir+"/../../test/fake/";
  if(!(await tool("guide",{topic:"source"})).includes("history"))throw Error("没拿到写法");
  const params={symbol:"ETH-USDT",period:"1h"};
  const feed={module:"okx",output:"candles",params};
  const manifest={name:"okx",title:"测试行情",about:"测试行情",goes:{http:["www.okx.com/bars"],socket:["ws.okx.com"]},
    symbols:{"*-USDT":"USDT"},gives:{candles:{...example.gives.candles,try:params}}};
  const code=(await Bun.file(dir+"module.js").text()).replace("https://market.test","https://www.okx.com").replace("wss://market.test","wss://ws.okx.com");
  await tool("write",{name:"okx",manifest,code});
  await tool("guide",{topic:"show"});
  await tool("show",{menu:{block:"chart",title:"测试行情",panes:[{layers:[{as:"candles",feed}]}]}});
  for(let i=0;i<100;i++){
    if((await tool("find",{})).includes("在收"))break;
    await Bun.sleep(10);
  }
  const data=await tool("query",{feed});
  if(!data.includes("在收")||!data.includes("暂收"))throw Error("没查到实时行情："+data);
  const at=data.match(/最新 (\S+)/)?.[1];
  if(!at)throw Error("没查到最新行情的时间");
  await tool("mark",{feed,at,text:"暂收 {close}"});
}finally{p.stdin.end();await p.exited}
export {};
