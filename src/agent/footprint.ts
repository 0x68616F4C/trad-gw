// bun build src/agent/footprint.ts --compile --outfile /tmp/.../bench
import { mkdtempSync, rmSync } from "node:fs";
import { rpc } from "./mcp";
import type { Ask, Client, Found, Result } from "../door";

const feed={module:"sample",output:"k",params:{period:"1m"}};
const found:Found={modules:[{name:"sample",n:1,live:true,errors:[],versions:[],manifest:{
  name:"sample",title:"样本",about:"",gives:{k:{kind:"candle@1",params:{period:"text"}}}
}}],sessions:[],feeds:[],blocks:[],pick:null};
const total=500000, step=60000, home=mkdtempSync("/tmp/gw-pages-");

function measure(n:number) {
  const p=Bun.spawnSync(["footprint","-p",String(process.pid)]);
  if(!p.success) throw Error("请在本机安装 footprint 后运行");
  console.log(n,p.stdout.toString().match(/phys_footprint.*$/gm));
}
function page(from:number,to:number):Result<"query"> {
  const end=Math.min(from+5000*step,to);
  const items=Array.from({length:(end-from)/step},(_,i)=>{
    const at=from+i*step;
    return {at, known:at+step, v:{open:105.5,high:120,low:99,close:101+i/1000,volume:i+0.5,turnover:i*123.4}};
  });
  const asOf=end-step;
  if(from===0 || end%(100000*step)===0) measure(end/step);
  return {state:{is:"live",last:asOf},asOf,covers:[[from,end]],items,next:end===to?null:end};
}

try {
  const ask=(async(q:Ask)=>q.do==="query"?page(q.from,q.to):found) as Client["call"];
  const args={feed,from:new Date(0).toISOString(),to:new Date(total*step).toISOString()};
  const t=performance.now();
  const r=await rpc(JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"query",arguments:args}}),{ask,home});
  console.log(JSON.stringify(r),performance.now()-t);
  measure(total);
  const file=Array.from(new Bun.Glob("tmp/*.csv").scanSync({cwd:home,absolute:true}))[0];
  if(!file || Number(Bun.spawnSync(["wc","-l",file]).stdout.toString().trim().split(/\s/)[0])!==total+1)
    throw Error("请核对导出的行数");
} finally {rmSync(home,{recursive:true,force:true})}
