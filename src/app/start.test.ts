import {block} from "./block";
import * as charts from "../draw";
import {openNet} from "../net";
import {openFake} from "../../test/fake";
import {test,expect,spyOn} from "bun:test";
import {chmodSync,mkdtempSync,rmSync} from "node:fs";
import {PassThrough} from "node:stream";
import {openTerm} from "../term";
import {connect} from "../door";
import {openKernel} from "../kernel";
import {fakeDesk} from "../desk";
import {Page} from "./page";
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

test("点选、编辑、批准、假 AI 经真 MCP 交模块、查实时、标记、关图满三十秒后撤销",async()=>{
  const home=mkdtempSync("/tmp/gw-journey-");
  await Bun.write(home+"/codex",`#!/bin/sh
if [ "$1" = login ]; then echo 'Logged in'; exit 0; fi
exec "${process.execPath}" "${import.meta.dir}/actor.ts" "$@"
`);
  chmodSync(home+"/codex",0o700);
  let offset=0, frames=0;
  const now=()=>Date.now()+offset;
  const fake=openFake({every:40,now});
  const hosts:string[][]=[];
  const kernel=openKernel({home,build:"dev",now,net:openNet({dial:()=>fake.origin}),
    approve:async a=>{hosts.push(a.hosts);return "yes"}});
  const ui=await terminal(),chart=await terminal();
  let painted=false,live=false,child:Bun.Subprocess|undefined,drawing:Promise<void>|undefined;
  chart.term.picture=async bytes=>{
    frames++;
    for(let i=0;i<bytes.length;i+=4)if(bytes[i]===23&&bytes[i+1]===189&&bytes[i+2]===149){painted=true;break}
  };
  chart.term.status=s=>{if(s==="idle")live=true};
  const desk=await connect({as:"desk",build:"dev"},{home,desk:{...fakeDesk(),watch:()=>()=>{},async open({argv}){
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
  const spawned=spyOn(Bun,"spawn"),draw=spyOn(charts,"draw");
  const marked=()=>draw.mock.calls.at(-1)?.[1].marks.some(m=>/^暂收 \d/.test(m.text))===true;
  try{
    await wait(()=>ui.text().includes("发给 Codex"));
    expect(ui.text()).toContain("Claude Code  未安装");
    expect(ui.text()).not.toContain("已登录");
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
    const feed=kernel.modules.hub.list()[0]!.feed;
    expect(kernel.store.marks(feed)[0]?.text).toBe("暂收 {close}");
    await wait(marked);
    const workers=()=>spawned.mock.calls.flatMap(([cmd],i)=>{
      if(!Array.isArray(cmd)||!cmd.some(arg=>String(arg).endsWith("/box/host.ts")))return [];
      const child=spawned.mock.results[i]?.value as Bun.Subprocess;
      return child.exitCode===null&&!child.signalCode?[child.pid]:[];
    });
    expect(workers()).toHaveLength(1);
    const [pid]=workers();
    expect(pid).toBeGreaterThan(0);
    const visible=(here:boolean)=>desk.call({do:"seen",where:"pane",here,visible:here});
    await visible(false);
    await wait(()=>kernel.modules.hub.list().every(x=>!x.who.length));
    expect(fake.connected).toBe(1);
    offset+=30000;
    await wait(()=>!fake.connected&&!workers().length&&!kernel.modules.hub.list().length);
    const count=frames;
    painted=live=false;
    await visible(true);
    await wait(()=>painted&&live&&frames>count&&fake.connected===1&&marked());
    expect(workers()).toHaveLength(1);
    expect(workers()[0]).not.toBe(pid);
    expect(kernel.store.marks(feed)).toHaveLength(1);
    const next=frames;
    offset+=3600000;
    fake.tick();
    await wait(()=>frames>next&&kernel.modules.hub.list()[0]?.state.last===Math.floor(now()/3600000)*3600000);
  }finally{
    spawned.mockRestore();draw.mockRestore();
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
  const manifest={name:"demo",title:"示例",about:"本机测试",goes:{http:["a.test/data","b.test/bars"],socket:["a.test","c.test"]},
    gives:{bars:{unit:"元",kind:"candle@1",params:{period:["1h"]},try:params}}};
  for(const ok of [true,false,true])store.saveVersion({
    manifest,code:"return {history(){return []}}",author:"test",checks:[{what:"测试",ok,say:""}],
  });
  store.activate("demo",3);
  store.permit("demo","b.test");
  for(const session of ["first","second"])store.mark({session,feed,at:0,text:"均线"});
  store.block("1","blocks",{block:"1",menu:{block:"chart",title:"示例图",panes:[{layers:[{as:"candles",feed}]}]},
    owner:"test",where:"chart",here:true,version:1});
  store.close();
  const asks:string[][]=[];
  const kernel=openKernel({home,build:"dev",approve:async a=>{asks.push(a.hosts);return "yes"}});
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
    expect(asks).toEqual([["a.test","c.test"]]);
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
    expect(ui.text()).toContain("谁来写");
    expect(ui.text()).not.toMatch(/已登录|未安装|未登录|无法确认/);
    expect(ui.text()).toMatch(/确认并发送.*会请你按一次指纹/);
    expect(ui.lines.every(s=>Bun.stringWidth(s)<=60)).toBeTrue();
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

test("模块报错最多占两行，能展开、收起，短错误不折叠",async()=>{
  const home=mkdtempSync("/tmp/gw-error-");
  const {openStore}=await import("../store");
  const store=openStore(home+"/store.db");
  const say="缺少字段"+"收盘价".repeat(30)+"请检查字段名";
  store.saveVersion({manifest:{name:"sample",title:"样本",about:"测试",gives:{}},code:"return {}",author:"test",
    checks:[{what:"检查",ok:false,say},{what:"检查",ok:false,say:"另一条错误"}]});
  store.close();
  const kernel=openKernel({home,build:"dev",approve:async()=>"no"});
  const c=await connect({as:"start",build:"dev"},{home});
  const ui=await terminal();
  const running=start(c,ui.term,{home,path:home,env:fakeDesk().env});
  try{
    await wait(()=>ui.text().includes("缺少字段"));
    const first=ui.lines.findIndex(s=>s?.includes("缺少字段"));
    expect(ui.lines[first+2]).toContain("另一条错误");
    expect(ui.text()).toContain("展开");
    expect(ui.text().replace(/\s/g,"")).not.toContain("请检查字段名");
    ui.input.write("\t\t\r");
    await wait(()=>ui.text().includes("收起"));
    expect(ui.text().replace(/\s/g,"")).toContain("请检查字段名");
    expect(ui.lines.every(s=>Bun.stringWidth(s)<=60)).toBeTrue();
    const row=ui.lines.findIndex(s=>s?.includes("收起"));
    const col=Bun.stringWidth(ui.lines[row]!.split("收起")[0]!)+1;
    ui.input.write("\x1b[<0;"+col+";"+row+"M");
    await wait(()=>ui.text().includes("展开"));
    expect(ui.text().replace(/\s/g,"")).not.toContain("请检查字段名");
  }finally{
    ui.term.close();await running;c.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("展开超过一屏的报错可以翻到末尾",async()=>{
  const ui=await terminal();
  try{
    const page=new Page(ui.term);
    function draw(){
      page.begin("已有行情");
      page.warning("sample","缺少字段".repeat(350)+"请检查字段名");
      page.end("","方向键移动");
    }
    draw();page.press();draw();
    expect(ui.lines[24]).toContain("下翻");
    expect(ui.text()).toContain("收起");
    expect(ui.text()).not.toContain("请检查字段名");
    for(let i=0;i<6&&!ui.text().includes("请检查字段名");i++){page.move(1);draw()}
    expect(ui.text()).toContain("请检查字段名");
    expect(ui.lines[24]).not.toContain("下翻");
    page.press();draw();
    expect(ui.text()).toContain("收起");
    page.press();draw();
    expect(ui.text()).toContain("展开");
  }finally{ui.term.close()}
});

test("设置列出未启用的长期收集，收回前指出依赖这份行情的图",async()=>{
  const home=mkdtempSync("/tmp/gw-settings-");
  const {openStore}=await import("../store");
  const db=openStore(home+"/store.db");
  const feed={module:"demo",output:"bars",params:{symbol:"ABC"}};
  db.keep(feed,true);
  db.permit("demo","a.test");
  const layer={as:"line",feed:{module:"avg",output:"avg",params:{},from:{input:feed}}};
  db.block("2","blocks",{block:"2",menu:{block:"chart",title:"均线图",panes:[{layers:[layer]}]},owner:"test",here:false,version:1});
  db.close();
  const kernel=openKernel({home,build:"dev"});
  const c=await connect({as:"start",build:"dev"},{home});
  const ui=await terminal();
  const running=start(c,ui.term,{home,path:home,env:[]});
  try{
    await wait(()=>ui.text().includes("S 设置"));
    ui.input.write("s");
    await wait(()=>ui.text().includes("a.test"));
    expect(ui.text()).toContain("ABC");
    expect(ui.text()).toContain("硬盘占用");
    expect(ui.text()).not.toContain("自动恢复");
    ui.input.write("\t\t\t\r");
    await wait(()=>kernel.store.setting("colors")==="red");
    ui.input.write("\t\t\t\r");
    await wait(()=>ui.text().includes("确认收回"));
    expect(ui.text()).toContain("均线图");
    expect(kernel.store.permits("demo")).toHaveLength(1);
    ui.input.write("\r");
    await wait(()=>ui.text().includes("还没有批准"));
    expect(kernel.store.permits("demo")).toHaveLength(0);
  }finally{
    ui.term.close();await running;c.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("窄屏隐藏设置入口时，点击标题不会打开设置",async()=>{
  const ui=await terminal();
  try {
    const page=new Page(ui.term);
    let opened=false;
    page.begin("标题".repeat(12),()=>{opened=true});
    page.end("","");
    expect(ui.text()).not.toContain("S 设置");
    const {cell}=ui.term.size();
    page.click(53*cell.w,cell.h);
    expect(opened).toBeFalse();
  } finally {ui.term.close()}
});

test("有图提示自动恢复，只在设置中明确开启或关闭时写入",async()=>{
  const home=mkdtempSync("/tmp/gw-resume-");
  const {openStore}=await import("../store");
  const db=openStore(home+"/store.db");
  const feed={module:"demo",output:"bars",params:{}};
  db.block("1","blocks",{block:"1",menu:{block:"chart",title:"图",panes:[{layers:[{as:"line",feed}]}]},owner:"a",version:1,here:true});
  db.close();
  const kernel=openKernel({home,build:"dev"});
  const ui=await terminal();
  const c=await connect({as:"start",build:"dev"},{home});
  const changes:boolean[]=[];
  const recovery={title:"重启后自动恢复图",details:"配置目标和命令",state:()=>changes.at(-1)??false,set:(on:boolean)=>{changes.push(on)}};
  let resume:string[]=[];
  ui.term.resume=argv=>{resume=argv};
  const running=start(c,ui.term,{home,path:home,env:[],recovery});
  try {
    await wait(()=>ui.text().includes("按 S"));
    expect(resume).toEqual([process.execPath,import.meta.dir+"/main.ts"]);
    ui.input.write("s");
    await wait(()=>ui.text().includes(recovery.details));
    expect(changes).toEqual([]);
    ui.input.write("\t\t\t\r");
    await wait(()=>changes.length===1);
    ui.input.write("\x1b[D\r");
    await wait(()=>changes.length===2);
    expect(changes).toEqual([true,false]);
  } finally {
    ui.term.close();await running;c.close();await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});
