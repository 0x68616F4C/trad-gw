import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { PassThrough } from "node:stream";
import { openFake } from "../../test/fake";
import type { Manifest } from "../base";
import { fakeDesk } from "../desk";
import { connect, type Client, type Open } from "../door";
import { openKernel } from "../kernel";
import { openNet } from "../net";
import { openStore } from "../store";
import { openTerm } from "../term";
import { block } from "./block";

async function wait(ok:()=>boolean) {
  for (let i=0;i<400;i++) {
    if (ok()) return;
    await Bun.sleep(5);
  }
  throw Error("请检查图块是否收到了推送和终端输入");
}

test("真实门和沙箱：断流重连、隐藏零帧、快速翻页和选区提问",async()=>{
  const home=mkdtempSync("/tmp/gw-chart-");
  const dir=import.meta.dir+"/../../test/fake/";
  const feed={module:"fake",output:"candles",params:{symbol:"A",period:"1m"}};
  const manifest:Manifest=await Bun.file(dir+"manifest.json").json();
  manifest.gives.funding={kind:"funding@1",unit:"小数",params:{symbol:"text"}};
  for (const [name,out] of Object.entries(manifest.gives))
    out.try=name==="candles"?feed.params:{symbol:"A"};
  const store=openStore(home+"/store.db");
  store.saveVersion({manifest,code:await Bun.file(dir+"module.js").text(),author:"test",checks:[]});
  store.activate("fake",1);
  store.permit("fake","market.test");
  store.close();
  const fake=openFake({every:0});
  const kernel=openKernel({build:"test",home,net:openNet({dial:()=>fake.origin}),approve:async()=>"no"});
  const opens:Open[]=[];
  const clients:Client[]=[];
  const input=new PassThrough(), output=new PassThrough();
  output.resume();
  const ready=openTerm({input,output,env:{SSH_TTY:"test"}});
  input.write("\x1b[?1016;1$y\x1b[?1;2c");
  const term=await ready;
  const frames:number[]=[];
  const sizes:number[][]=[];
  const hashes:(number|bigint)[]=[];
  const states:string[]=[];
  let busy=false, overlap=false;
  term.status=s=>states.push(s);
  term.picture=async (bytes,w,h)=>{
    if (busy) overlap=true;
    busy=true;
    expect(bytes.length).toBe(w*h*4);
    frames.push(bytes[0]!);
    sizes.push([w,h]);
    hashes.push(Bun.hash(bytes));
    await Bun.sleep(12);
    busy=false;
  };
  let running:Promise<void>|undefined;
  try {
    const desk=await connect({build:"test",as:"desk"},{home,desk:{
      ...fakeDesk(),async open(o){opens.push(o);return "pane";}
    }});
    clients.push(desk);
    const start=await connect({build:"test",as:"start"},{home});
    clients.push(start);
    await start.call({do:"setting",key:"ai",value:"codex"});
    const panes=["candles","volume"].map(as=>({layers:[{as,feed}]}));
    const shown=await start.call({do:"show",menu:{block:"chart",title:"模拟",panes}});
    let resume:string[]=[];
    term.resume=argv=>{resume=argv};
    running=block(shown.block,"test",term,"pane",home);
    expect(resume).toEqual([process.execPath,import.meta.dir+"/main.ts","block",shown.block]);
    await wait(()=>states.includes("idle") && frames.length>0);
    expect((await start.call({do:"find"})).feeds[0]!.who).toEqual(["pane"]);
    const show=(visible:boolean)=>desk.call({do:"seen",where:"pane",here:true,visible});
    let written=0;
    output.on("data",b=>written+=b.length);
    input.write("\x1b[<0;100;180M\x1b[<32;220;180M");
    await wait(()=>busy);
    await show(false);
    await show(true);
    await show(false);
    await Bun.sleep(35);
    const paused=frames.length, n=states.length, bytes=written;
    input.write("\x1b[?997;2n\x1b[4;700;1050t\x1b[<0;380;180m");
    output.emit("resize");
    input.write("\x1b[4;700;1050t");
    fake.tick();
    await Bun.sleep(210);
    expect((await start.call({do:"find"})).feeds[0]!.who).toEqual(["pane"]);
    expect([frames.length,states.length,written]).toEqual([paused,n,bytes]);
    const wake=performance.now();
    await show(true);
    await wait(()=>frames.length>paused && !busy);
    expect(performance.now()-wake).toBeLessThan(300);
    expect(frames[paused]).toBe(255);
    expect(sizes[paused]).toEqual([1050,700]);
    input.write("\x1b[<0;380;180m\x1b[?997;1n");
    expect((await start.call({do:"find"})).pick).toBeFalsy();
    fake.half();
    fake.disconnect();
    await wait(()=>states.includes("blocked"));
    await wait(()=>states.at(-1)==="idle");
    await desk.call({do:"seen",where:"pane",here:false, visible: false});
    await Bun.sleep(60);
    const hidden=frames.length;
    input.write("\x1b[?997;2n\x1b[4;700;1050t");
    fake.tick();
    await Bun.sleep(200);
    expect(frames.length).toBe(hidden);
    await desk.call({do:"seen",where:"pane",here:true, visible: true});
    await wait(()=>frames.at(-1)===255);
    await Bun.sleep(210);
    const still=frames.length;
    await Bun.sleep(210);
    expect(frames.length).toBe(still);
    const count=fake.requests.length;
    input.write("\x1b[<65;240;200M".repeat(30)+"\x1b[<66;240;200M".repeat(18));
    await wait(()=>fake.requests.length>count);
    await wait(()=>states.at(-1)==="idle");
    input.write("0\x1b[<0;100;250M\x1b[<32;380;250M\x1b[<0;380;250m\r");
    await wait(()=>opens.length===2);
    const pick=(await start.call({do:"find"})).pick!;
    expect(pick.feed).toEqual(feed);
    expect(pick.span[0]).toBeLessThan(pick.span[1]);
    expect(opens[1]!.argv[0]).toBe("codex");
    expect(opens[1]!.argv.at(-1)).toContain(String(pick.span[0]));
    expect(opens[1]!.beside).toBe("pane");
    expect(opens[1]!.argv.join(" ")).not.toContain("/usr/bin/env");
    const hourly={...feed,params:{...feed.params,period:"1h"}};
    const prev=frames.length;
    await start.call({do:"show",block:shown.block,menu:{block:"chart",title:"小时",
      panes:[{layers:[{as:"candles",feed:hourly}]}]}});
    await wait(()=>frames.length>prev);
    input.write("\r");
    await wait(()=>opens.length===3);
    const asked=opens[2]!.argv.at(-1)!;
    expect(JSON.parse(asked.slice(asked.indexOf("{")))).toEqual({feed:pick.feed,from:pick.span[0],to:pick.span[1]});
    expect((await start.call({do:"find"})).pick).toEqual(pick);
    const before=frames.length;
    await start.call({do:"show",block:shown.block,menu:{block:"book",title:"盘口",
      feed:{module:"fake",output:"book",params:{symbol:"A"}}}});
    await wait(()=>frames.length>before && fake.symbols.some(symbol=>symbol==="A"));
    await Bun.sleep(180);
    const book=frames.length;
    fake.tick();
    await wait(()=>frames.length>book);
    await show(false);
    await Bun.sleep(40);
    const sleeping=frames.length;
    fake.tick();
    await Bun.sleep(150);
    fake.tick();
    await Bun.sleep(200);
    expect(frames.length).toBe(sleeping);
    await show(true);
    await wait(()=>frames.length>sleeping);
    // 静止后强制整张重画，首帧必须已经是同一份盘口。
    await start.call({do:"setting",key:"colors",value:"green"});
    await wait(()=>frames.length>sleeping+1);
    expect(hashes[sleeping]).not.toBe(hashes[sleeping-1]);
    expect(hashes[sleeping]).toBe(hashes.at(-1));
    expect(overlap).toBe(false);
    const hinted=hashes.at(-1);
    input.write(" ");
    await wait(()=>hashes.at(-1)!==hinted);
    let title="";
    term.title=s=>{title=s};
    await start.call({do:"show",block:shown.block,menu:{block:"table",title:"表格",feed}});
    await wait(()=>title==="表格");
    input.write("u");
    await wait(()=>title==="盘口");
    input.write("U");
    await wait(()=>title==="表格");
    const funding={module:"fake",output:"funding",params:{symbol:"A"}};
    await start.call({do:"show",block:shown.block,menu:{block:"chart",title:"资金费率",
      panes:[{layers:[{as:"bars",feed:funding}]}]}});
    await wait(()=>kernel.store.covers(funding).length>0);
    // 即使正好错过结算，首屏也要包含前一天。
    expect(kernel.store.covers(funding)[0]![0]).toBeLessThan(Date.now()-86400000);
    let closed=false;
    term.on("close",()=>{closed=true});
    input.write("Q");
    await wait(()=>closed);
  } finally {
    term.close();
    await running;
    for (const c of clients) c.close();
    await kernel.close();
    await fake.close();
    rmSync(home,{recursive:true,force:true});
  }
},9000);
