import { setTimeout as sleep } from "node:timers/promises";
import type { Desk } from "./index";

const block = /^block:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const cmd = ["rex", "--autostart=false"];
const invalid = () => new Error("无法识别 Rex 的返回值，请检查版本和会话");

function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw invalid();
  return v as Record<string, unknown>;
}

export function placed(data: unknown) {
  const { blocks } = object(data);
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
  const p = Bun.spawn([...cmd, ...args], { stdout: "pipe", stderr: "pipe", signal });
  const [code, out, err] = await Promise.all([p.exited, p.stdout.text(), p.stderr.text()]);
  if (code !== 0) throw new Error("请检查 Rex 会话和目标格子：" + err.trim());
  return object(JSON.parse(out));
}

async function* events(session: string, signal: AbortSignal) {
  const p = Bun.spawn([...cmd, "events", "-s", session, "--json"], {
    stdout: "pipe", stderr: "ignore", signal,
  });
  try {
    const decoder = new TextDecoder();
    for await (const bytes of p.stdout) yield decoder.decode(bytes, { stream: true });
  } finally {
    p.kill();
    await p.exited;
  }
}

export function observe(
  stream: (signal: AbortSignal) => AsyncIterable<string>,
  snapshot: (signal: AbortSignal) => Promise<Set<string>>,
  notify: Parameters<Desk["watch"]>[0],
) {
  const controller = new AbortController();
  const { signal } = controller;
  let last: Set<string> | undefined;
  async function sync() {
    const next = await snapshot(signal);
    if (last && !signal.aborted) {
      for (const id of last) if (!next.has(id)) notify(id, false);
      for (const id of next) if (!last.has(id)) notify(id, true);
    }
    last = next;
  }

  async function listen() {
    let delay = 100;
    while (!signal.aborted) {
      try {
        if (!last) await sync();
        if (signal.aborted) return;
        let pending = "";
        let first = true;
        for await (const chunk of stream(signal)) {
          if (signal.aborted) return;
          const lines = (pending + chunk).split("\n");
          pending = lines.pop()!;
          // 订阅成功会收到自己的 client_connected，这时再取快照才不会漏掉连接期间的变化。
          let changed = false;
          for (const line of lines) {
            const msg = object(JSON.parse(line));
            if (msg.type !== "session_event") continue;
            const event = object(object(msg.payload).event);
            if (first || event.type === "session_view_changed") changed = true;
            first = false;
          }
          if (changed) {
            await sync();
            delay = 100;
          }
        }
      } catch {
        // 断流和坏快照都保留上次的集合，避免把未知误报为关闭。
      }
      if (!signal.aborted) await sleep(delay, undefined, { signal }).catch(() => {});
      delay = Math.min(delay * 2, 5000);
    }
  }
  void listen();
  return () => controller.abort();
}

export function rexDesk(session = process.env.REX_SESSION || process.env.REX_BLOCK): Desk {
  if (!session) throw new Error("请从 Rex 中启动，或传入会话编号");
  // 启动格子也可能被关，先记下它所属的会话，回退开页时仍能准确定位。
  if (block.test(session)) {
    const p = Bun.spawnSync([...cmd, "api", "call", "-s", session, "session.view"]);
    if (!p.success) throw new Error("找不到启动格子，请从 Rex 会话中重新启动");
    const id = object(JSON.parse(p.stdout.toString())).session_id;
    if (typeof id !== "string" || !id.startsWith("session:")) throw invalid();
    session = id;
  }
  const target = ["-s", session];
  const api = (method: string, args: Record<string, string>, signal?: AbortSignal) =>
    call(["api", "call", ...target, method, JSON.stringify(args)], signal);
  const snapshot = async (signal?: AbortSignal) => placed(await api("session.list_blocks", {}, signal));
  const labels = new Map<string, string>();
  return {
    name: "rex",
    here(env) { return env.REX_BLOCK && block.test(env.REX_BLOCK) ? env.REX_BLOCK : null; },
    async open({ argv, label, beside, side = "right" }) {
      if (!argv[0]) throw new Error("请在 argv 里指定要运行的程序");
      const run = [...target, "--json", "--focus=false", "--shell=none", "--label=" + label, "--", ...argv];
      let output;
      if (beside && block.test(beside) && (await snapshot()).has(beside)) {
        try {
          output = await call(["split", "-b", beside, "--split", side, ...run]);
        } catch (err) {
          if ((await snapshot()).has(beside)) throw err;
        }
      }
      output ??= await call(["run", ...run]);
      const ids = output.block_ids;
      if (!Array.isArray(ids) || typeof ids[0] !== "string" || !block.test(ids[0])) throw invalid();
      return ids[0];
    },
    async close(id) {
      await api("block.close", { block_id: id });
      labels.delete(id);
    },
    async front(id) { await api("session.focus_block", { block_id: id }); },
    watch(f) { return observe(signal => events(session, signal), snapshot, f); },
    async badge(id, state, msg) {
      // 进程状态只能由格子内的程序写，用格子标签给外部调用者显示提醒。
      if (!labels.has(id)) {
        if (state === "none") return;
        const { blocks } = await api("session.list_blocks", {});
        if (!Array.isArray(blocks)) throw invalid();
        const old = blocks.find(b => object(b).block_id === id);
        const label = object(old).label;
        labels.set(id, typeof label === "string" ? label : "");
      }
      const label = state === "none" ? labels.get(id)! : "⏳ " + (msg || "等你批准");
      await api("session.set_block_label", { block_id: id, label });
      if (state === "none") labels.delete(id);
    },
  };
}
