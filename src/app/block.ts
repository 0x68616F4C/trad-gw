import { noteKey, feedKey, type Feed, type Manifest, type Output } from "../base";
import { connect, gatewayArgv, type Client, type Push } from "../door";
import { units } from "../kinds";
import { checkMenu, type Menu } from "../menu";
import type { Term } from "../term";
import { Series } from "./series";
import { View } from "./view";
import { geometry, screen } from "./screen";

export async function block(id:string,build:string,term:Term,where?:string,home?:string) {
  const exec=gatewayArgv();
  const view=new View();
  const modules=new Map<string,Manifest>();
  let paint=screen(term,view,modules);
  const data=new Map<string,Series>();
  const done=Promise.withResolvers<void>();
  let menu:Menu|undefined, client:Client|undefined;
  let serial=0, revision=0, message="", hidden=false, closed=false;
  let selection:{feed:Feed;from:number;to:number;ready:Promise<boolean>}|undefined;
  let placeholder:Timer|undefined, expiry:Timer|undefined, hint="";
  function notice(text:string) {
    clearTimeout(expiry);
    hint=text;
    if (hint) expiry=setTimeout(dismiss,4000);
  }
  function dismiss() {
    if (!hint) return;
    notice("");
    schedule();
  }
  let busy=false, dirty=false, pending:Timer|undefined, lastFrame=-Infinity, urgent=false;
  let size=geometry(term), dark=term.look().dark;
  function status({is,why}:Series["state"]) {
    term.status(is==="live"?"idle":is==="filling"?"working":"blocked",why?.slice(0,120));
  }
  function fail(e:unknown) {
    if (closed) return;
    message=String(e instanceof Error?e.message:e).slice(0,90);
    if (hidden) return;
    term.status("blocked",message);
    if (menu) schedule();
    else term.text(1,[{s:message}]);
  }
  function reset() {
    const first=data.values().next().value;
    if (!first) return;
    selection=undefined;
    // 结算通常相隔数小时，只放大视窗，不改变无周期事件的覆盖范围。
    const step=menu?.block==="chart" && first.out.kind==="funding@1" ? 8*3600000 : first.period;
    view.reset(step,first.weekly,size.w/size.ratio,Date.now());
  }
  function earlier() {
    if (!client?.connected || message) return;
    for (const s of data.values()) {
      if (s.out.past===false || view.range.from>=s.from) continue;
      const from=Math.max(0,Math.floor(view.range.from-(view.range.to-view.range.from)*0.2));
      if (Date.now()-from > 512*(s.period ?? 1000)) {
        const loading=s.history(view.range,(from,to)=>client!.call({do:"query",feed:s.feed,from,to}));
        void loading?.then(()=>{if (data.get(feedKey(s.feed))===s) schedule();},fail);
        continue;
      }
      const old=s.from;
      s.from=from;
      void client!.call({do:"more",sub:s.sub,from}).catch(e=>{s.from=old;fail(e);});
    }
  }
  function schedule(immediate=true) {
    dirty=true;
    if (immediate && !urgent) {
      urgent=true;
      clearTimeout(pending);
      pending=undefined;
    }
    if (hidden || closed || pending || busy || !menu) return;
    // 列表只排一次刷新，到点读取最新状态，停推也能画出最后一份。
    const interval=menu.block==="chart"?(urgent?32:125):200;
    const delay=Math.max(1,Math.ceil(lastFrame+interval-performance.now()));
    pending=setTimeout(async()=>{
      pending=undefined;
      if (hidden || closed || !menu) return;
      clearTimeout(placeholder);
      busy=true;
      dirty=urgent=false;
      lastFrame=performance.now();
      try {
        earlier();
        await paint(menu,data,client?.connected?message:"网关已断开，正在重连",hint);
      } catch(e) {
        if (!hidden) term.status("blocked",String(e).slice(0,100));
      } finally {
        busy=false;
        if (closed) term.close();
        else if (dirty) schedule(urgent);
      }
    },delay);
  }

  async function setup(raw:Menu,changed:boolean) {
    const token=++revision;
    const found=await client!.call({do:"find"});
    if (token!==revision || closed) return;
    modules.clear();
    for (const m of found.modules) if (m.manifest) modules.set(m.name,m.manifest);
    function output(f:Feed):Output {
      const out=modules.get(f.module)?.gives[f.output];
      if (!out) throw Error("请检查模块 "+f.module+" 是否已启用");
      return out;
    }
    const next=checkMenu(raw,f=>{const o=output(f);return {kind:o.kind,...units(f,name=>modules.get(name))};});
    const same=JSON.stringify(menu)===JSON.stringify(next);
    message="";
    notice(changed && menu && !same?"图已改，按 U 退回":"");
    if (!same) {
      for (const s of data.values()) void client!.call({do:"drop",sub:s.sub}).catch(fail);
      data.clear();
      menu=next;
      if (!hidden) term.title(next.title);
      const feeds=next.block==="chart"?next.panes.flatMap(p=>p.layers.map(l=>l.feed)):[next.feed];
      for (const f of feeds) if (!data.has(feedKey(f))) data.set(feedKey(f),new Series(f,output(f),++serial));
      view.periods=next.block==="chart"
        ? next.panes.map(p=>data.get(feedKey(p.layers[0]!.feed))!) : [];
      reset();
      // 旧选区走翻页查询，实时订阅只从默认窗口开始。
      for (const s of data.values()) s.from=Math.max(0,Math.floor(view.range.from));
      const pick=found.pick;
      if (pick && pick.id===id && next.block==="chart") {
        const pane=next.panes.findIndex(p=>noteKey(p.layers[0]!.feed)===noteKey(pick.feed));
        if (pane>=0) {
          view.restore(pane,pick.span);
          selection={feed:pick.feed,from:pick.span[0],to:pick.span[1],ready:Promise.resolve(true)};
        }
      }
    }
    for (const s of data.values()) {
      void client!.call({do:"use",sub:s.sub,feed:s.feed,from:s.from}).catch(fail);
    }
    // 已有历史通常紧随菜单，避免在旧图前闪出一张空图。
    clearTimeout(placeholder);
    placeholder=setTimeout(schedule,100);
  }

  function receive(x:Push) {
    if (closed) return;
    try {
      if (x.do==="colors") {
        paint=screen(term,view,modules,x.red);
        schedule();
      } else if (x.do==="seen") {
        const pause=!x.here || !x.visible;
        if (hidden===pause) return;
        hidden=pause;
        term.pause(hidden);
        if (hidden) {
          clearTimeout(pending);
          pending=undefined;
          view.blur();
        } else {
          if (menu) term.title(menu.title);
          const all=[...data.values()];
          const state=all.find(s=>s.state.is!=="live") ?? all[0];
          if (message) fail(message);
          else if (state) status(state.state);
          lastFrame=-Infinity;
          schedule();
        }
      } else if (x.do==="menu") void setup(x.menu,x.changed).catch(fail);
      else if (x.do==="marks") {
        const s=data.get(feedKey(x.feed));
        if (!s || JSON.stringify(s.marks)===JSON.stringify(x.items)) return;
        s.marks=x.items;
        schedule();
      } else if ("sub" in x) {
        const s=[...data.values()].find(v=>v.sub===x.sub);
        if (!s) return;
        if (x.do==="state") {
          if (!x.state.covers && x.state.is===s.state.is && x.state.why===s.state.why) return;
          s.state=x.state;
          if (!hidden) status(x.state);
        } else {
          // 翻旧成交时保持首行不动，滚回顶部才跟随最新成交。
          const first=menu?.block==="table" && view.rows.offset?s.items.at(-1-view.rows.offset):undefined;
          if (!s.add(x.items,x.do==="past"?x.covers:undefined)) return;
          if (first) {
            const i=s.items.findLastIndex(row=>row.at===first.at && row.id===first.id);
            view.rows.offset=s.items.length-1-Math.max(0,i);
          }
          const latest=s.items.at(-1);
          if (latest && s===data.values().next().value) view.advance(latest.at);
          if (menu?.block==="chart" && x.do==="now" && x.items.every(item=>item.at>=view.range.to)) return;
        }
        schedule(x.do!=="now");
      }
    } catch(e) {fail(e);}
  }

  let asking=false;
  async function ask() {
    if (!view.pick || !selection || !client || menu?.block!=="chart" || asking) return;
    const {feed,from,to,ready}=selection;
    asking=true;
    try {
      if (!await ready) return;
      const ai=await client.call({do:"setting",key:"ai"});
      if (ai!=="codex" && ai!=="claude") throw Error("请先在开始页选择 AI");
      const agent=await import("../agent");
      await client.call({do:"open",argv:agent.launch(ai,agent.ask(id,{feed,from,to}),{exec}),label:"分析选区",beside:where});
    } finally {asking=false;}
  }

  term.on("close",()=>{
    closed=true;
    clearTimeout(expiry);
    clearTimeout(placeholder);
    clearTimeout(pending);
    client?.close();
    done.resolve();
  });
  term.on("key",key=>{
    if (key==="q") {
      if (busy) { closed=true; return; }
      return term.close();
    }
    if (hidden) return;
    dismiss();
    if (key==="u" || key==="U") return void client?.call({do:"undo"}).catch(e=>{
      if (closed) return;
      if (!menu) return fail(e);
      message="";
      notice(e instanceof Error?e.message:String(e));
      schedule();
    });
    if (key===" ") {view.space=true;return;}
    if (key==="\r" || key==="\n") return void ask().catch(fail);
    if (key==="0") reset();
    else if (key==="\x1b") view.cancel();
    else return;
    message="";
    schedule();
  });
  term.on("mouse",m=>{
    if (hidden || !menu || !client) return;
    if (m.kind==="down" || m.kind==="wheel") dismiss();
    if (menu.block!=="chart") {
      if (m.kind==="wheel" && m.dy && view.scroll(m.dy)) schedule();
      return;
    }
    const before=view.pick;
    if (view.mouse(m)) schedule();
    if (m.kind==="up" && view.pick && view.pick!==before) {
      const [from,to]=view.pick;
      const feed=menu.panes[view.pane]!.layers[0]!.feed;
      const ready=client.call({do:"pick",feed,from,to}).catch(e=>{fail(e);return false;});
      selection={feed,from,to,ready};
    }
  });
  term.on("resize",()=>{
    const next=geometry(term);
    if (JSON.stringify(next)===JSON.stringify(size)) return;
    size=next;
    view.cursor=undefined;
    schedule();
  });
  term.on("look",()=>{
    if (dark===term.look().dark) return;
    dark=!dark;
    schedule();
  });
  try {
    term.resume([...exec,"block",id]);
    // welcome 和 menu 可能在同一次读取里到达。
    const queue:Push[]=[];
    client=await connect({as:"block",block:id,build,where},{home,on:x=>client?receive(x):queue.push(x)});
    if (closed) return;
    for (const x of queue) receive(x);
    await done.promise;
  } finally {
    client?.close();
    term.close();
  }
}
