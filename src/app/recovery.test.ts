import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { openStore } from "../store";
import { openTerm } from "../term";
import { block } from "./block";

async function wait(check:()=>boolean) {
  for (let i=0;i<300;i++) {
    if (check()) return;
    await Bun.sleep(8);
  }
  throw Error("等待图块或内核超时，请检查重连");
}

test("强杀独立内核后灰显旧图，重启再接上，静止时不出帧",async()=>{
  const home=mkdtempSync("/tmp/gw-reconnect-");
  const store=openStore(home+"/store.db");
  const params={period:"1h"};
  const feed={module:"replay",output:"bars",params};
  const period=3600000;
  const end=Math.floor(Date.now()/period)*period;
  const items=Array.from({length:100},(_,i)=>({
    at:end-(100-i)*period,known:end-(99-i)*period,
    v:{open:100,high:110,low:90,close:105,volume:100}
  }));
  store.saveVersion({
    manifest:{name:"replay",title:"回放",about:"回放",gives:{
      bars:{unit:"元",kind:"candle@1",params:{period:["1h"]},try:params}
    }},
    code:"return {history(){return []}}",author:"test",checks:[]
  });
  store.activate("replay",1);
  store.add(feed,1,items);
  store.cover(feed,1,[items[0]!.at,end]);
  const menu={block:"chart",title:"回放",panes:[{layers:[{as:"candles",feed}]}]};
  store.block("1","blocks",{block:"1",menu,owner:"test",here:true,version:1});
  store.close();
  const input=new PassThrough(), output=new PassThrough();
  output.resume();
  const opened=openTerm({input,output,env:{SSH_TTY:"test"}});
  input.write("\x1b[?1;2c");
  const term=await opened;
  const colors:number[]=[];
  const messages:string[]=[];
  term.status=(s,msg)=>messages.push(msg ?? s);
  term.picture=async bytes=>{
    let green=0;
    for(let i=0;i<bytes.length;i+=4) if (bytes[i]===23 && bytes[i+1]===189 && bytes[i+2]===149) green++;
    colors.push(green);
  };
  const path=home+"/kernel.pid";
  const pid=()=>Number(readFileSync(path,"utf8"));
  const running=block("1","test",term,"pane",home);
  try {
    await wait(()=>messages.includes("idle") && (colors.at(-1)??0)>100);
    const first=pid();
    process.kill(first,"SIGKILL");
    await wait(()=>messages.some(m=>m.includes("内核断开")));
    await wait(()=>pid()!==first && messages.at(-1)==="idle" && (colors.at(-1)??0)>100);
    expect(colors.slice(colors.findIndex(n=>n>100)).includes(0)).toBe(true);
    await Bun.sleep(100);
    const n=colors.length;
    await Bun.sleep(220);
    expect(colors.length).toBe(n);
  } finally {
    term.close();
    await running;
    if (existsSync(path)) {
      const p=pid();
      if (p>1) try { process.kill(p,"SIGTERM"); } catch {}
      await wait(()=>!existsSync(path));
    }
    rmSync(home,{recursive:true,force:true});
  }
},9000);
