// 考试从真实开始页取命令，避免在测试里抄一份拼话逻辑。
import {PassThrough} from "node:stream";
import {openTerm} from "../../term";
import {positionEnv} from "../../desk";
import type {Client} from "../../door";
import {start} from "../../app/start";
import okx from "../../app/starters/okx.json";
import binance from "../../app/starters/binance.json";
import hyperliquid from "../../app/starters/hyperliquid.json";
export {block} from "../../app/block";
export const markets=[okx,binance,hyperliquid];

export async function terminal(){
  const input=new PassThrough(),output=Object.assign(new PassThrough(),{columns:100,rows:36});
  output.resume();
  const pending=openTerm({input,output,env:{SSH_TTY:"test"}});
  input.write("\x1b[?1;2c");
  const term=await pending;
  const lines:string[]=[];
  term.text=(n,runs)=>{lines[n]=runs.map(r=>r.s).join("")};
  return {term,input,lines};
}

export async function choose(c:Client,home:string,ai:string,title:string,argv:Promise<string[]>){
  const {term,input,lines}=await terminal();
  await c.call({do:"setting",key:"ai",value:ai});
  const page=start(c,term,{home,env:positionEnv});
  try {
    for(let i=0;i<300&&!lines.some(s=>s?.includes("交易所"));i++)await Bun.sleep(20);
    const row=lines.findIndex(s=>s?.includes("交易所")&&s.includes(title));
    if(row<0||!lines.join("").includes("发给 "+(ai==="claude"?"Claude Code":"Codex")))
      throw Error("请检查开始页选项和 AI 登录状态 "+lines.join(" "));
    const col=Bun.stringWidth(lines[row]!.split(title)[0]!)+1;
    input.write("\x1b[<0;"+col+";"+row+"M");
    input.write("\r");
    return await Promise.race([argv,Bun.sleep(1500).then(()=>{throw Error("未发出命令 "+lines.join(" "))})]);
  } finally {term.close();await page}
}
