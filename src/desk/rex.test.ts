import { expect, test } from "bun:test";
import { placed, observe } from "./rex";

const id = "block:01a2bb99-8474-7acc-bd08-6abe01e030c0";
test("残缺快照不能当成全关", () => {
  for (const data of [null, {}, { blocks: [null] }, { blocks: [{ block_id: id }] }])
    expect(() => placed(data)).toThrow();
  expect(placed({ blocks: [{ block_id: id, placement: "detached" }] }).size).toBe(0);
});

test("半行、重复事件、掉线期间关掉、重连后放回、退订", async () => {
  const event = JSON.stringify({type:"session_event", payload:{event:{type:"session_view_changed"}}}) + "\n";
  let connections = 0;
  let visible = true;
  const seen: boolean[] = [];
  const done = Promise.withResolvers<void>();
  async function* stream() {
    if (++connections === 1) {
      yield event;
      visible = false;
      yield event.slice(0, 10);
      return;
    }
    yield event.replace("session_view_changed", "client_connected");
    visible = true;
    yield event.slice(0, 10);
    yield event.slice(10) + event;
    done.resolve();
  }
  const stop = observe(stream, async () => new Map(visible ? [[id,true]] : []),
    (_, here) => seen.push(here));
  await done.promise;
  stop();
  expect(seen).toEqual([false, true]);
});

test("全局会话增删，移动格子不中断", async () => {
  let ids: string[] = [];
  let moving = false;
  const seen: boolean[] = [];
  const done = Promise.withResolvers<void>();
  async function* stream() {
    yield '{"type":"session_created"}\n';
    ids = [id];
    yield '{"type":"session_created"}\n';
    moving = true;
    yield '{"type":"session_event","payload":{"event":{"type":"session_view_changed"}}}\n';
    ids = [];
    yield '{"type":"session_destroyed"}\n';
    done.resolve();
  }
  const stop = observe(stream, async () => {
    if (moving) {
      moving = false;
      return new Map<string,boolean>();
    }
    return new Map(ids.map(k=>[k,true]));
  }, (_, here) => seen.push(here));
  await done.promise;
  stop();
  expect(seen).toEqual([true, false]);
});

test("会话转交位置变量名，不把当前位置写进启动命令", async () => {
  const { rexDesk } = await import("./rex");
  const { launch } = await import("../agent/index");
  const ui = rexDesk("");
  expect(ui.env).toEqual(["REX_BLOCK"]);
  const args = launch("codex","查看行情",{exec:["gw"]});
  expect(args).toContain('mcp_servers.gateway.env_vars=["GW_HOME","REX_BLOCK"]');
});

test("首份快照失败不报关闭，重连再读基线，只报告已知位置的差异", async () => {
  const seen: [string, boolean][] = [];
  const done = Promise.withResolvers<void>();
  let attempts = 0;
  async function* stream() {
    yield "";
    if (attempts >= 3) done.resolve();
  }
  const stop = observe(stream, async () => {
    if (attempts === 1) throw Error("快照失败");
    return new Map([[id,true], ["无关位置",false]]);
  }, (where, here) => seen.push([where, here]), async () => {
    attempts++;
    return new Map([[id, attempts === 3], ["已关", attempts !== 3]]);
  });
  try {
    await done.promise;
    expect(seen).toEqual([[id, true], ["已关", false]]);
  } finally { stop(); }
});

test("后台基线、未知焦点、坏快照与断流都不误报关闭", async()=>{
  const {view}=await import("./rex");
  const windows=[{window_id:"window:a",layers:[{blocks:[{block_id:id}]}]},
    {window_id:"window:b",layers:[]}];
  const snapshot=(active_window_id?:string)=>view({windows,active_window_id}).ids;
  expect(()=>view({windows:null})).toThrow();
  expect(()=>view({windows:[{window_id:"window:a",layers:null}]})).toThrow();
  expect(snapshot().get(id)).toBeTrue();
  expect(snapshot("window:missing").get(id)).toBeTrue();
  expect(snapshot("window:b").get(id)).toBeFalse();
  const changes:boolean[]=[];
  const done=Promise.withResolvers<void>();
  let round=0, bad=false;
  async function* stream(){
    yield "";
    if (++round===1) {
      bad=true;
      yield '{"type":"session_created"}\n';
    }
    if (round===3) done.resolve();
  }
  const stop=observe(stream,async()=>{
    if (bad) {bad=false; throw Error("快照损坏");}
    return snapshot("window:b");
  },(where,here,visible)=>{if(where===id && here)changes.push(visible);},
    async()=>new Map([[id,true]]));
  try {
    await done.promise;
    expect(changes.slice(0,5)).toEqual([false,true,false,true,false]);
  } finally {stop();}
});
