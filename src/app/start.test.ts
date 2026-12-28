import {block} from "./block";
import {openNet} from "../net";
import {openFake} from "../../test/fake";
import {test,expect} from "bun:test";
import {chmodSync,mkdtempSync,rmSync} from "node:fs";
import {PassThrough} from "node:stream";
import {openTerm} from "../term";
import {connect} from "../door";
import {openKernel} from "../kernel";
import {fakeDesk} from "../desk";
import {start} from "./start";

async function terminal(){
  const input=new PassThrough(),output=Object.assign(new PassThrough(),{columns:60,rows:24});
  output.resume();
  const pending=openTerm({input,output,env:{SSH_TTY:"test"}});
  input.write("\x1b[?1;2c");
  const term=await pending;
  const lines:string[]=[];
  term.text=(n,runs)=>{lines[n]=runs.map(r=>r.s).join("")};
  return {input,term,lines,text:()=>lines.join("\n")};
}

async function wait(ok:()=>boolean){
  for(let i=0;i<300;i++){if(ok())return;await Bun.sleep(10)}
  throw Error("请检查开始页、界面和内核的回复");
}

test("没有 AI 时也要批准，拒绝或无法弹窗均不开格、不交模块",async()=>{
  const home=mkdtempSync("/tmp/gw-start-");
  let count=0,opens=0;
  const kernel=openKernel({home,build:"dev",approve:async()=>++count===1?"no":"cannot"});
  const desk=await connect({as:"desk",build:"dev"},{home,desk:{...fakeDesk(),async open(){opens++;return "pane"}}});
  const c=await connect({as:"start",build:"dev"},{home});
  const ui=await terminal();
  const running=start(c,ui.term,{home,path:home,env:fakeDesk().env});
  try{
    await wait(()=>ui.text().includes("未安装"));
    ui.input.write("\r");
    await wait(()=>ui.text().includes("没有同意"));
    ui.input.write("\r");
    await wait(()=>ui.text().includes("无法弹出"));
    expect(opens).toBe(0);
    expect((await c.call({do:"find"})).modules).toEqual([]);
    expect(ui.lines.every(s=>Bun.stringWidth(s)<=60)).toBeTrue();
  }finally{
    ui.term.close();await running;c.close();desk.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("点选、编辑、批准、假 AI 经真 MCP 交模块和摆图，首帧有行情",async()=>{
  const home=mkdtempSync("/tmp/gw-journey-");
  await Bun.write(home+"/codex",`#!/bin/sh
if [ "$1" = login ]; then echo 'Logged in'; exit 0; fi
exec "${process.execPath}" "${import.meta.dir}/actor.ts" "$@"
`);
  chmodSync(home+"/codex",0o700);
  const fake=openFake({every:40});
  const hosts:string[][]=[];
  const kernel=openKernel({home,build:"dev",net:openNet({dial:()=>fake.origin}),
    approve:async a=>{hosts.push(a.hosts);return "yes"}});
  const ui=await terminal(),chart=await terminal();
  let painted=false,live=false,child:Bun.Subprocess|undefined,drawing:Promise<void>|undefined;
  chart.term.picture=async bytes=>{
    for(let i=0;i<bytes.length;i+=4)if(bytes[i]===23&&bytes[i+1]===189&&bytes[i+2]===149){painted=true;break}
  };
  chart.term.status=s=>{if(s==="idle")live=true};
  const desk=await connect({as:"desk",build:"dev"},{home,desk:{...fakeDesk(),async open({argv}){
    if(argv[0]===home+"/codex"){
      if(!hosts.length)throw Error("未先批准");
      child=Bun.spawn(argv,{stderr:"inherit",env:{GW_HOME:home}});
      return "agent-1";
    }
    if(argv.at(-2)!=="block")throw Error("请检查图块命令");
    drawing=block(argv.at(-1)!,"dev",chart.term,"pane",home);
    return "pane";
  }}});
  const c=await connect({as:"start",build:"dev"},{home});
  const running=start(c,ui.term,{home,path:home,env:fakeDesk().env});
  try{
    await wait(()=>ui.text().includes("已登录"));
    const row=ui.lines.findIndex(s=>s?.includes("币种"));
    const col=Bun.stringWidth(ui.lines[row]!.split("ETH")[0]!)+1;
    ui.input.write("\x1b[<0;"+col+";"+row+"M");
    await wait(()=>ui.text().includes("ETH-USDT"));
    expect(ui.lines.every(s=>Bun.stringWidth(s)<=60)).toBeTrue();
    ui.input.write("e加均线\r\r");
    await wait(()=>painted&&live&&ui.text().includes("运行中"));
    expect(hosts).toEqual([["www.okx.com","ws.okx.com"]]);
    expect(await child?.exited).toBe(0);
    expect(await c.call({do:"setting",key:"ai"})).toBe("codex");
    expect(fake.symbols).toContain("ETH-USDT");
    expect(ui.text()).toContain("测试行情");
  }finally{
    ui.term.close();chart.term.close();child?.kill();await child?.exited;await drawing;await running;
    desk.close();c.close();await kernel.close();await fake.close();
    rmSync(home,{recursive:true,force:true});
  }
},8000);

test("管理页能停启、跳过坏版本回退、聚焦图和按会话清标记",async()=>{
  const home=mkdtempSync("/tmp/gw-manage-");
  const {openStore}=await import("../store");
  const store=openStore(home+"/store.db");
  const params={period:"1h"},feed={module:"demo",output:"bars",params};
  const manifest={name:"demo",title:"示例",about:"本机测试",goes:{http:[],socket:[]},
    gives:{bars:{unit:"元",kind:"candle@1",params:{period:["1h"]},try:params}}};
  for(const ok of [true,false,true])store.saveVersion({
    manifest,code:"return {history(){return []}}",author:"test",checks:[{what:"测试",ok,say:""}],
  });
  store.activate("demo",3);
  for(const session of ["first","second"])store.mark({session,feed,at:0,text:"均线"});
  store.block("1","blocks",{block:"1",menu:{block:"chart",title:"示例图",panes:[{layers:[{as:"candles",feed}]}]},
    owner:"test",where:"chart",here:true,version:1});
  store.close();
  const kernel=openKernel({home,build:"dev",approve:async()=>"no"});
  let front="";
  const desk=await connect({as:"desk",build:"dev"},{home,desk:{...fakeDesk(),watch:()=>()=>{},async front(id){front=id}}});
  const c=await connect({as:"start",build:"dev"},{home});
  const ui=await terminal();
  const running=start(c,ui.term,{home,path:home,env:fakeDesk().env});
  function click(text:string){
    const row=ui.lines.findIndex(s=>s?.includes(text));
    if(row<0)throw Error("没找到 "+text+"\n"+ui.text());
    const col=Bun.stringWidth(ui.lines[row]!.split(text)[0]!)+1;
    ui.input.write("\x1b[<0;"+col+";"+row+"M");
  }
  try{
    await wait(()=>ui.text().includes("运行中"));
    click("停用");await wait(()=>ui.text().includes("启用"));
    click("启用");await wait(()=>ui.text().includes("运行中"));
    click("退回上一版");await wait(()=>ui.text().includes("第 1 版"));
    click("打开");await wait(()=>front==="chart");
    click("first");click("清除该会话");
    await wait(()=>ui.text().includes("已清除"));
    expect((await c.call({do:"find"})).sessions).toEqual([{session:"second",marks:1}]);
  }finally{
    ui.term.close();await running;c.close();desk.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("批准自带 OKX 后交完整模块，经过真沙箱检查，不提前开图",async()=>{
  const home=mkdtempSync("/tmp/gw-builtin-");
  const order:string[]=[];
  const kernel=openKernel({home,build:"dev",
    approve:async a=>{order.push(a.hosts.join(","));return "yes"},
    net:{
      async http(){order.push("请求");throw Error("测试断线")},
      join(){order.push("连接");throw Error("测试断线")},
      close(){},
    },
  });
  const c=await connect({as:"start",build:"dev"},{home});
  const ui=await terminal();
  const running=start(c,ui.term,{home,path:home,env:fakeDesk().env});
  try{
    await wait(()=>ui.text().includes("确认并检查"));
    ui.input.write("\r");
    await wait(()=>order.length>1);
    expect(order[0]).toBe("www.okx.com,ws.okx.com");
    const draft=await c.call({do:"draft",name:"okx"});
    expect(draft?.code).toBe(await Bun.file(import.meta.dir+"/../../modules/okx/module.js").text());
    expect(draft?.checks.slice(0,2).map(x=>x.ok)).toEqual([true,true]);
    expect(draft?.live).toBeFalse();
    expect((await c.call({do:"find"})).blocks).toEqual([]);
  }finally{
    ui.term.close();await running;c.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("键盘切换交易所和周期，记住 AI，修改文字不扩大许可",async()=>{
  const home=mkdtempSync("/tmp/gw-options-");
  for(const ai of ["codex","claude"]){
    const login=ai==="codex"?"Logged in":'{"loggedIn":true}';
    await Bun.write(home+"/"+ai,"#!/bin/sh\necho '"+login+"'\n");
    chmodSync(home+"/"+ai,0o700);
  }
  let permitted:string[]=[];
  const kernel=openKernel({home,build:"dev",approve:async a=>{permitted=a.hosts;return "no"}});
  const c=await connect({as:"start",build:"dev"},{home});
  await c.call({do:"setting",key:"ai",value:"claude"});
  const ui=await terminal();
  const running=start(c,ui.term,{home,path:home,env:fakeDesk().env});
  try{
    await wait(()=>ui.text().includes("发给 Claude Code"));
    ui.input.write(" "+"\t".repeat(4)+" ");
    await wait(()=>ui.text().includes("BTCUSDT"));
    expect(ui.text()).toContain("stream.binance.com");
    ui.input.write("\t "+"\t".repeat(5)+" ");
    await wait(()=>ui.text().includes("BTC 永续 1m"));
    ui.input.write("e\x1b[200~ extra.example\x1b[201~\r\r");
    await wait(()=>ui.text().includes("没有同意"));
    expect(permitted).toEqual(["api.hyperliquid.xyz"]);
    expect(await c.call({do:"setting",key:"ai"})).toBe("codex");
  }finally{
    ui.term.close();await running;c.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});
