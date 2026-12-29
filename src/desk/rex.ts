import { setTimeout as sleep } from "node:timers/promises";
import { recovery } from "./rex/resume";
import type { Baseline, Desk } from "./index";

export const positionEnv = ["REX_BLOCK"];
const block = /^block:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const sessionId = /^session:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const program=()=>Bun.which("rex",{PATH:process.env.PATH});
const cmd = () => [program()??"rex", "--autostart=false"];
const invalid = () => new Error("无法识别 Rex 的返回值，请检查版本和会话");

function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw invalid();
  return v as Record<string, unknown>;
}

export function placed(data: unknown) {
  const { blocks } = object(data);
  if (blocks === null) return new Set<string>();
  if (!Array.isArray(blocks)) throw invalid();
  const ids = new Set<string>();
  for (const item of blocks) {
    const { block_id, placement, window_id } = object(item);
    if (typeof block_id !== "string" || !block.test(block_id) || typeof placement !== "string") throw invalid();
    if (placement === "placed") {
      if (typeof window_id !== "string" || !window_id.startsWith("window:")) throw invalid();
      ids.add(block_id);
    }
  }
  return ids;
}

async function call(args: string[], signal?: AbortSignal) {
  const p = Bun.spawn([...cmd(), ...args], { stdout: "pipe", stderr: "pipe", signal });
  const [code, out, err] = await Promise.all([p.exited, p.stdout.text(), p.stderr.text()]);
  if (code !== 0) throw new Error("请检查 Rex 会话和目标格子：" + err.trim());
  return object(JSON.parse(out));
}

async function* events(signal: AbortSignal) {
  const p = Bun.spawn([...cmd(), "events", "--json"], {
    stdout: "pipe", stderr: "ignore", signal,
  });
  try {
    // 全局订阅没有首条握手事件，启动后再核对一次，包括重连期间的变化。
    yield "";
    const decoder = new TextDecoder();
    for await (const bytes of p.stdout) yield decoder.decode(bytes, { stream: true });
  } finally {
    p.kill();
    await p.exited;
  }
}

export function observe(
  stream: (signal: AbortSignal) => AsyncIterable<string>,
  snapshot: (signal: AbortSignal) => Promise<Map<string, boolean>>,
  notify: Parameters<Desk["watch"]>[0],
  baseline?: Baseline,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let last: Map<string, boolean> | undefined;
  const background = new Set<string>();
  function report(id: string, here: boolean, visible: boolean) {
    if (here && !visible) background.add(id);
    else background.delete(id);
    notify(id, here, visible);
  }
  async function sync(saved?: Map<string, boolean>) {
    let next = await snapshot(signal);
    // 两个会话的快照可能恰好跨过一次移动。确认真的消失才通知离开。
    const missing = saved ? [...saved].some(([id, here]) => here && !next.has(id))
      : last && [...last.keys()].some(id => !next.has(id));
    if (missing) next = await snapshot(signal);
    if (signal.aborted) return;
    // 键存在表示仍在，值只管能否看见。基线不落可见性，默认看得见。
    if (saved) {
      for (const [id, here] of saved) {
        const visible = next.get(id);
        if (visible !== (here ? true : undefined)) report(id, visible !== undefined, !!visible);
      }
    } else if (last) {
      for (const id of last.keys()) if (!next.has(id)) report(id, false, false);
      for (const [id, visible] of next)
        if (last.get(id) !== visible) report(id, true, visible);
    }
    last = next;
  }

  async function listen() {
    let delay = 100;
    while (!signal.aborted) {
      try {
        if (baseline) await sync(await baseline());
        else if (!last) await sync();
        if (signal.aborted) return;
        let pending = "";
        let first = true;
        for await (const chunk of stream(signal)) {
          if (signal.aborted) return;
          const lines = (pending + chunk).split("\n");
          pending = lines.pop()!;
          let changed = first;
          first = false;
          for (const line of lines) {
            const msg = object(JSON.parse(line));
            if (msg.type === "session_created" || msg.type === "session_destroyed") {
              changed = true;
              continue;
            }
            if (msg.type !== "session_event") continue;
            const payload = object(msg.payload);
            const event = object(payload.event);
            if (event.type === "session_view_changed") changed = true;
          }
          if (changed) {
            await sync();
            delay = 100;
          }
        }
      } catch {
        // 断流和坏快照都保留上次的集合，避免把未知误报为关闭。
      }
      if (!signal.aborted && last) {
        for (const id of background) {
          last.set(id, true);
          report(id, true, true);
        }
      }
      if (!signal.aborted) await sleep(delay, undefined, { signal }).catch(() => {});
      delay = Math.min(delay * 2, 5000);
    }
  }
  void listen();
  return () => controller.abort();
}

async function sessions(signal?: AbortSignal) {
  const { sessions } = await call(["api", "call", "session.list"], signal);
  if (sessions === null) return [];
  if (!Array.isArray(sessions)) throw invalid();
  return sessions.map(row => {
    const { session_id } = object(row);
    if (typeof session_id !== "string" || !sessionId.test(session_id)) throw invalid();
    return session_id;
  });
}

function api(id: string, method: string, args: Record<string, string>, signal?: AbortSignal) {
  if (!block.test(id) && !sessionId.test(id)) throw invalid();
  return call(["api", "call", "-s", id, method, JSON.stringify(args)], signal);
}

function array(data: unknown) {
  if (data === null) return [];
  if (!Array.isArray(data)) throw invalid();
  return data.map(object);
}

export function view(data: unknown) {
  const { windows, active_window_id } = object(data);
  const ids = new Map<string, boolean>();
  if (windows === null) throw invalid();
  const rows = array(windows);
  const known = typeof active_window_id === "string" && active_window_id.startsWith("window:") &&
    rows.some(w => w.window_id === active_window_id);
  let focus: string | undefined;
  for (const w of rows) {
    if (typeof w.window_id !== "string" || !w.window_id.startsWith("window:")) throw invalid();
    if (w.window_id === active_window_id && typeof w.focused_block_id === "string")
      focus = w.focused_block_id;
    if (w.layers === null) throw invalid();
    for (const layer of array(w.layers)) {
      if (layer.blocks === null) throw invalid();
      for (const { block_id } of array(layer.blocks)) {
        if (typeof block_id !== "string" || !block.test(block_id)) throw invalid();
        if (ids.has(block_id)) throw invalid();
        ids.set(block_id, !known || w.window_id === active_window_id);
      }
    }
  }
  return { ids, focus };
}

export async function online(){
  if(!program())return false;
  try{await sessions(AbortSignal.timeout(2000));return true}catch{return false}
}

export async function running(id:string){
  if(!block.test(id))return false;
  const signal=AbortSignal.timeout(2000);
  try{
    const info=await call(["block","call","-s",id,"-b",id,"process"],signal);
    return info.last_exit===null;
  }catch{return signal.aborted} // 机器忙时问不到，不能当成已退出。
}

export function rexDesk(start = process.env.REX_BLOCK || process.env.REX_SESSION): Desk {
  const recent = new Set<string>();
  function active(id: string) {
    recent.delete(id);
    recent.add(id);
  }
  if (start && block.test(start)) {
    const p = Bun.spawnSync([...cmd(), "api", "call", "-s", start, "session.view"]);
    if (p.success) {
      const id = object(JSON.parse(p.stdout.toString())).session_id;
      if (typeof id === "string" && sessionId.test(id)) active(id);
    }
  } else if (start && sessionId.test(start)) active(start);

  async function current(signal?: AbortSignal) {
    const ids = await sessions(signal);
    for (const id of recent) if (!ids.includes(id)) recent.delete(id);
    return ids;
  }
  let focused: Map<string, string | undefined> | undefined;
  async function snapshot(signal?: AbortSignal) {
    const ids = await current(signal);
    const groups = await Promise.all(ids.map(async id => view(await api(id, "session.view", {}, signal))));
    const all = new Map<string, boolean>();
    const next = new Map<string, string | undefined>();
    for (const [i, group] of groups.entries()) {
      const sid = ids[i]!;
      // 改标签和后台开页也会触发视图事件，只有焦点变化算切到这个会话。
      if (focused && group.focus && group.focus !== focused.get(sid)) active(sid);
      next.set(sid, group.focus);
      for (const [id, visible] of group.ids) all.set(id, visible || !!all.get(id));
    }
    focused = next;
    return all;
  }
  const labels = new Map<string, string>();
  return {
    name: "rex",
    env: positionEnv,
    recovery: Bun.main.startsWith("/$bunfs/") && program() ? recovery(process.execPath) : undefined,
    here(env) { return env.REX_BLOCK && block.test(env.REX_BLOCK) ? env.REX_BLOCK : null; },
    async open({ argv, env, label, beside, side = "right" }) {
      if (!argv[0]) throw new Error("请在 argv 里指定要运行的程序");
      const vars = Object.entries(env ?? {}).map(([key,value]) => "--env=" + key + "=" + value);
      const run = ["--json", "--focus=false", "--shell=none", "--label=" + label, ...vars, "--", ...argv];
      let output;
      if (beside && block.test(beside)) {
        try {
          output = await call(["split", "-s", beside, "-b", beside, "--split", side, ...run]);
        } catch (err) {
          if ((await snapshot()).has(beside)) throw err;
        }
      }
      if (!output) {
        const ids = await current();
        const id = [...recent].at(-1) ?? ids.at(-1);
        if (id) output = await call(["run", "-s", id, ...run]);
        else {
          if (!beside?.startsWith("start:link:")) throw Error("请先打开一个会话再开图");
          const created=await call(["new","--json","--shell=none","--window="+label,...vars,"--",...argv]);
          output=array(created.initial_windows)[0];
          if(!output)throw invalid();
        }
      }
      const ids = output.block_ids;
      if (!Array.isArray(ids) || typeof ids[0] !== "string" || !block.test(ids[0])) throw invalid();
      return ids[0];
    },
    async close(id) {
      await api(id, "block.close", { block_id: id });
      labels.delete(id);
    },
    async front(id) { await api(id, "session.focus_block", { block_id: id }); },
    watch(f, baseline) {
      return observe(events, snapshot, f, baseline);
    },
    async badge(id, state, msg) {
      // 进程状态只能由格子内的程序写，用格子标签给外部调用者显示提醒。
      if (!labels.has(id)) {
        if (state === "none") return;
        const { blocks } = await api(id, "session.list_blocks", {});
        if (!placed({ blocks }).has(id)) throw Error("请先把格子放回窗口再改标签");
        const old = array(blocks).find(b => b.block_id === id);
        const label = object(old).label;
        labels.set(id, typeof label === "string" ? label : "");
      }
      const label = state === "none" ? labels.get(id)! : "⏳ " + (msg || "等你批准");
      await api(id, "session.set_block_label", { block_id: id, label });
      if (state === "none") labels.delete(id);
    },
  };
}
