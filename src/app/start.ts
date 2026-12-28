import {launch,status,type AI} from "../agent";
import {gatewayArgv,gatewayHome,type Client,type Found} from "../door";
import type {Term} from "../term";
import type {Recovery} from "../desk";
import {settings} from "./settings";
import {Editor,Page} from "./page";
import okx from "./starters/okx.json";
import binance from "./starters/binance.json";
import hyper from "./starters/hyperliquid.json";
import template from "./starters/template.json";
import manifest from "../../modules/okx/manifest.json";
import code from "../../modules/okx/module.js" with {type:"text"};

function problem(detail:string){
  const reason=/许可|批准/.test(detail)?"网站未获批准，请重新申请":
    /超时|断开|连接失败/.test(detail)?"行情没接通，请检查网络后重试":
    /known|\bat\b|时间/.test(detail)?"行情时间不对，请让 AI 修正模块":
    /read|解码|解析/.test(detail)?"模块没读懂行情，请让 AI 修正读法":
    /缺少|字段/.test(detail)?"行情字段不对，请让 AI 修正模块":"模块检查出错，请让 AI 查看并修复";
  return reason+"。详情："+detail;
}
const choices=[okx,binance,hyper];
const agents:AI[]=["codex","claude"];
const names=["Codex","Claude Code","自带 OKX"];
const states={off:"已停",live:"在收",filling:"补历史",down:"断开",error:"出错"};

type Options={recovery?:Recovery;home?:string;path?:string;env:string[]};

export async function start(c:Client,t:Term,{home,path,env,recovery}:Options){
  const exec=gatewayArgv();
  const done=Promise.withResolvers<void>();
  const page=new Page(t),prompt=new Editor(),session=new Editor();
  let market=okx,coin="BTC",period="1h",ai=2;
  let message="",busy=false,closed=false,loading=true,dashboard=false;
  let found:Found,watch:Timer|undefined, tracking=false;
  const labels:string[]=[];
  const ready:boolean[]=[];
  t.on("close",()=>{closed=true;clearTimeout(watch);done.resolve()});
  t.title("行情网关");
  t.resume(exec);
  function update(){
    const args:Record<string,string>={title:market.title,market:market.market,name:market.name,
      symbol:market.symbol.replace("{coin}",coin),period,hosts:market.hosts.join("、")};
    prompt.text=template.replace(/\{(\w+)\}/g,(_,key:string)=>args[key]!);
  }
  function select(i:number){
    if(i===2&&market!==okx)exchange(okx);
    ai=i;
    if(ready[i])void c.call({do:"setting",key:"ai",value:agents[i]}).catch(fail);
  }
  function exchange(m:typeof okx){
    market=m;
    if(!m.coins.includes(coin))coin=m.coins[0]!;
    if(!m.periods.includes(period))period=m.periods[0]!;
    if(m!==okx && ai===2)ai=Math.max(0,ready.indexOf(true));
    update();
  }
  let configuring=false;
  function back(){void run(async()=>{if(dashboard)await refresh(true);screen(dashboard)})}
  const options=settings(c,page,gatewayHome(home),run,back,home,recovery);
  function configure(){
    void run(async()=>{await options.load();screen(dashboard);configuring=true});
  }
  function screen(list:boolean){
    configuring=false;
    dashboard=list;
    page.editor=undefined;
    page.focus=page.scroll=0;
    message="";
  }
  function fail(e:unknown){
    message=(e instanceof Error?e.message:String(e)).replace(/^(Error: )+/,"");
    t.status("blocked",message.slice(0,120));
    draw();
  }
  async function run(f:()=>Promise<void>){
    if(busy)return;
    busy=true;message="";t.status("idle");
    try{await f()}catch(e){fail(e)}
    finally{busy=false;draw()}
  }
  async function refresh(details=false){
    found=await c.call({do:"find"});
    if(!details)return;
    for(const m of found.modules){
      if(m.versions[0]?.ok!==false)continue;
      const draft=await c.call({do:"draft",name:m.name});
      if(draft)m.errors=[...new Set([...draft.errors,...m.errors])];
    }
  }
  let generation=0;
  function stop(){
    generation++;
    clearTimeout(watch);tracking=false;t.status("idle");
  }
  async function send(){
    if(tracking)return;
    const agent=agents[ai];
    if(agent&&!ready[ai])throw Error(labels[ai]+"，或选择自带 OKX");
    if(agent&&!prompt.text.trim())throw Error("请先写下要发给 AI 的话");
    const exe=agent&&Bun.which(agent,{PATH:path??process.env.PATH});
    if(agent&&!exe)throw Error("找不到 "+names[ai]+"，请安装后重开网关");
    if(agent)await c.call({do:"setting",key:"ai",value:agent});
    const {name,title,hosts}=market;
    const previous=(await c.call({do:"draft",name}))?.n;
    await refresh();
    const old=new Map(found.blocks.map(b=>[b.block,b.version]));
    message="请在系统窗口确认访问网站";
    t.status("blocked","等你批准");draw();
    if(closed)return;
    const grant=await c.call({do:"propose",name,title,hosts,why:"读取公开行情，画 "+coin+" "+period+" K 线"});
    if(!grant.ok)throw Error(grant.say);
    if(closed)return;
    const ticket=++generation;
    tracking=true;t.status("working");
    // 门只给图块推送，等待提交时才查进度。
    let showing=false;
    async function follow(){
      if(closed||ticket!==generation)return;
      try{
        const draft=await c.call({do:"draft",name});
        if(draft?.live||agent&&draft?.n===previous)await refresh();
        if(closed||ticket!==generation)return;
        const chart=found.blocks.some(b=>b.where && old.get(b.block)!==b.version && b.menu.block==="chart" &&
          b.menu.panes.some(p=>p.layers.some(l=>l.feed.module===name)));
        if(chart && found.modules.some(m=>m.name===name&&m.live)){
          stop();screen(true);draw();return;
        }
        if(draft && draft.n!==previous){
          const passed=draft.checks.filter(x=>x.ok).length;
          const bad=draft.checks.find(x=>x.ok===false);
          message="第 "+draft.n+" 版 · "+passed+" 项通过 · "+(bad?problem(bad.say):draft.live?"已上线，正在摆图":"正在检查");
          if(!agent && bad)throw Error(message);
          if(!draft.live&&!bad&&!draft.checks.some(x=>x.what==="进度"))
            throw Error(draft.checks.at(-1)?.say||"未上线，请在已有行情里查看模块");
          if(!agent && draft.live && !showing){
            showing=true;
            const feed={module:name,output:"candle",params:{symbol:coin+"-USDT",period}};
            await c.call({do:"show",menu:{block:"chart",title:"OKX  "+coin+"  "+period,panes:[{layers:[{as:"candles",feed}]}]}});
          }
        }
      }catch(e){
        if(closed||ticket!==generation)return;
        if(c.connected){stop();fail(e);return}
        message="内核已断开，正在重连";
      }
      draw();
      if(ticket===generation&&!closed)watch=setTimeout(follow,650);
    }
    try{
      if(agent&&exe){
        const argv=launch(agent,prompt.text,{exec,env});
        argv[0]=exe;
        await c.call({do:"open",argv,label:title+" 行情"});
        message=names[ai]+" 正在写模块";
      }else{
        message="正在检查自带 OKX 模块";
        void c.call({do:"write",name,manifest,code}).catch(e=>{if(ticket===generation){stop();fail(e)}});
      }
      void follow();
    }catch(e){stop();throw e}
  }
  function cancel(){
    stop();
    message="已停止等待，会话和检查仍可继续。可选择自带 OKX。";
  }
  function form(){
    page.buttons("谁来写",names,ai,select);
    labels.forEach((s,i)=>{if(!ready[i])page.note("          "+s,page.muted)});
    page.line();
    page.buttons("交易所",choices.map(m=>m.title),choices.indexOf(market),i=>exchange(choices[i]!));
    if(t.size().rows>=24)page.line();
    page.buttons("币种",market.coins,market.coins.indexOf(coin),i=>{coin=market.coins[i]!;update()});
    if(t.size().rows>=24)page.line();
    page.buttons("周期",market.periods,market.periods.indexOf(period),i=>{period=market.periods[i]!;update()});
    page.line();
    page.note("访问网站  "+market.hosts.join("  ·  "),page.muted);
    page.line();
    if(ai!==2){
      page.note("发给 "+names[ai]+" 的话   ·   E 编辑",page.accent,true);
      page.field(prompt);
    }else{
      page.note("用自带模块画 "+coin+" / USDT  "+period+" 现货 K 线",page.accent,true);
      page.note("无需 AI。批准后先检查行情，检查通过才上线。",page.muted);
    }
    page.line();
    if(tracking)page.buttons("",["停止等待"],0,cancel);
    else page.buttons("",[ai===2?"确认并检查":"确认并发送","已有行情"],0,
      i=>i?void run(async()=>{await refresh(true);screen(true)}):void run(send),
      "会请你按一次指纹");
  }
  function manage(){
    page.buttons("",["新建行情","刷新"],0,i=>i?void run(()=>refresh(true)):screen(false));
    if(found.blocks.length&&recovery&&!options.enabled())page.note("重启后想回到这些图？按 S 在设置里开启自动恢复。",page.muted);
    page.line();page.note("模块",page.accent,true);
    if(!found.modules.length)page.note("还没有模块",page.muted);
    for(const m of found.modules){
      page.note(m.name+"  ·  "+(m.n?"第 "+m.n+" 版":"未上线")+"  ·  "+(m.live?"运行中":"已停"));
      for(const err of m.errors)page.warning(m.name,problem(err));
      const prev=m.versions.find(v=>v.ok&&v.n<(m.n??0));
      if(m.n)page.buttons("",prev?[m.live?"停用":"启用","退回上一版"]:[m.live?"停用":"启用"],-1,i=>void run(async()=>{
        const name=m.name;
        if(!i)await c.call({do:m.live?"stop":"start",name});
        else if(prev)await c.call({do:"rollback",name,n:prev.n});
        await refresh();
      }));
    }
    page.line();page.note("图块",page.accent,true);
    if(!found.blocks.length)page.note("还没有图",page.muted);
    for(const b of found.blocks)page.buttons("",["打开  "+b.block+"  "+b.menu.title],-1,()=>void run(async()=>{
      if(b.where&&!b.here)await c.call({do:"open",argv:[...exec,"block",b.block],label:b.menu.title});
      else if(b.where)await c.call({do:"show",block:b.block});
      else await c.call({do:"show",block:b.block,menu:b.menu});
      await refresh();
    }));
    page.line();page.note("谁在收",page.accent,true);
    if(!found.feeds.length)page.note("暂时没有订阅",page.muted);
    for(const {feed,state,who,always} of found.feeds){
      page.note([feed.module,feed.output,...Object.values(feed.params),states[state.is]].join("  "));
      page.note([always?"一直收":"",...who].filter(Boolean).join("、")||"无人使用",page.muted);
      if(state.why)page.warning(JSON.stringify(feed),state.is==="error"?problem(state.why):state.why);
    }
    if(!found.sessions.length)return;
    page.line();page.note("清除标记  ·  选择或输入会话编号",page.accent,true);
    for(const {session:s,marks} of found.sessions)page.buttons("",[s+"  ·  "+marks+" 条"],-1,()=>{session.text=s});
    page.field(session);
    page.buttons("",["清除该会话的标记"],-1,()=>void run(async()=>{
      if(!found.sessions.some(s=>s.session===session.text.trim()))throw Error("请先选择有标记的会话");
      await c.call({do:"forget",session:session.text.trim()});
      await refresh();session.text="";
      message="已清除该会话的标记";
    }));
  }
  function draw(){
    if(closed)return;
    page.begin(configuring?"设置":dashboard?"已有行情":"新建行情",configuring||loading||tracking?undefined:configure);
    if(loading)page.note("正在查找 AI…",page.muted);
    else if(configuring)options.draw();
    else if(dashboard)manage();
    else form();
    page.end(message,page.editor?"左右移动  Ctrl-U 清空  回车完成":tracking?"Esc 停止等待，可改用自带 OKX   Q 退出":
      "方向键移动   空格选择   回车确认   Q 退出");
  }
  t.on("key",k=>{
    if(!page.editor&&k.toLowerCase()==="q")return t.close();
    if(loading||busy)return;
    if(tracking){
      if(k==="\x1b")cancel();
    }else if(page.editor){
      if(["\r","\n","\x1b"].includes(k))page.editor=undefined;
      else page.editor.key(k);
    }else if(configuring&&k==="\x1b")back();
    else if(!configuring&&k.toLowerCase()==="s")configure();
    else if(k==="\x1b[C"||k==="\x1b[B"||k==="\t")page.move(1);
    else if(k==="\x1b[D"||k==="\x1b[A"||k==="\x1b[Z")page.move(-1);
    else if(k===" "||(configuring||dashboard||page.last)&&(k==="\r"||k==="\n"))page.press();
    else if(k==="\r"||k==="\n")void run(send);
    else if(configuring)return;
    else if(k.toLowerCase()==="e")page.editor=dashboard?(found.sessions.length?session:undefined):ai!==2?prompt:undefined;
    else if(k.toLowerCase()==="r")void run(()=>refresh(true));
    draw();
  });
  t.on("paste",s=>{page.editor?.insert(s);draw()});
  t.on("mouse",m=>{
    if(loading||busy)return;
    if(m.kind==="wheel"&&!tracking)page.move(Math.sign(m.dy??0));
    else if(m.kind==="down"&&m.button===0){
      page.click(m.x,m.y,tracking);
    }else return;
    draw();
  });
  t.on("resize",draw);t.on("look",draw);draw();
  const [pref,results]=await Promise.all([c.call({do:"setting",key:"ai"}),Promise.all(agents.map(a=>status(a,path))),refresh(true)]);
  results.forEach((s,i)=>{
    ready[i]=s==="ready";
    labels[i]=names[i]+"  "+({ready:"已登录",missing:"未安装，见 "+(i?"claude.ai/code":"developers.openai.com/codex"),
      login:"未登录，运行 "+(i?"claude auth login":"codex login"),unknown:"无法确认登录，请运行 "+(i?"claude auth status":"codex login status")})[s];
  });
  const saved=agents.findIndex(a=>a===pref);
  ai=saved>=0&&ready[saved]?saved:ready.includes(true)?ready.indexOf(true):2;
  loading=false;update();screen(!!(found!.modules.length||found!.blocks.length));draw();
  await done.promise;
}
