import type { Item, Params } from "../base/types.ts";
import { system } from "./system.ts";
import { ask, lines, record, type HttpAsk, type HttpReply } from "./wire.ts";

export type { HttpAsk, HttpReply };
export type Options = {
  exec: string[];
  reads: string[];
  http?: (r: HttpAsk) => Promise<HttpReply>;
  log?: (text: string) => void;
  memory?: number;
  onRead?(batch: Read, groups: unknown[]): void;
};
type Target = { output: string; params: Params };
type Read = { line: string; epoch: number; texts: string[]; now: number };
export type Box = {
  load(code: string): Promise<void>;
  history(a: Target & { from: number; to: number; now: number }): Promise<unknown>;
  live(a: Target): Promise<unknown>;
  forget(line: string): void;
  read(a: Read): Promise<unknown[]>;
  calc(a: Target & { inputs: Record<string, Item[]>; now: number }): Promise<unknown>;
  close(): Promise<void>;
  readonly gone: Promise<string>;
};

type Job = {
  op: string;
  rows?: number;
  timer: ReturnType<typeof setTimeout>;
  deadline?: ReturnType<typeof setTimeout>;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  requests: number;
  logs: number;
  waiting: boolean;
};

export async function openBox(o: Options): Promise<Box> {
  const os = system();
  const limit = (o.memory ?? 300) * 1e6;
  if (!Number.isFinite(limit) || limit <= 0) throw Error("请用正数指定内存上限（MB）");
  const proc = Bun.spawn(os.command(o.exec, o.reads), {
    env: {}, cwd: "/", stdin: "pipe", stdout: "pipe", stderr: "ignore",
  });
  const jobs = new Map<string, Job>();
  let reason = "";
  let timer: ReturnType<typeof setTimeout>;
  function watch() {
    clearTimeout(timer);
    if (reason) return;
    const bytes = os.memory(proc.pid);
    if (bytes !== null && bytes > limit) return stop("沙箱内存超限，请减少一次处理的数据量");
    timer = setTimeout(watch, jobs.size ? 50 : 1000);
  }
  function stop(why: string) {
    if (reason) return;
    reason = why;
    clearTimeout(timer);
    for (const job of jobs.values()) {
      clearTimeout(job.timer);
      clearTimeout(job.deadline);
      job.reject(Error(why));
    }
    jobs.clear();
    if (proc.exitCode === null && !proc.signalCode) proc.kill(9);
  }

  async function send(msg: unknown) {
    if (reason) return;
    try {
      proc.stdin.write(JSON.stringify(msg) + "\n");
      await proc.stdin.flush();
    } catch {
      stop("沙箱输入已断开，请检查进程是否退出");
    }
  }

  function budget(op: string) {
    return setTimeout(() => stop(op + " 超时，请把连续计算缩短到 5 秒内"), 5000);
  }

  async function http(id: string, job: Job, req: HttpAsk) {
    clearTimeout(job.timer);
    job.waiting = true;
    let reply: unknown;
    try {
      if (!o.http) throw Error("没有 HTTP 权限，请检查模块的联网许可");
      const { status, body } = await o.http(req);
      if (!Number.isInteger(status) || typeof body !== "string" || Buffer.byteLength(body) > 10e6)
        throw Error("请检查 HTTP 状态码和正文，正文最多 10 MB");
      reply = { status, body };
    } catch (e) {
      reply = { error: e instanceof Error ? e.message : String(e) };
    }
    if (!jobs.has(id)) return;
    job.timer = budget(job.op);
    job.waiting = false;
    await send({ id, reply });
  }

  function receive(x: unknown) {
    if (!record(x) || typeof x.id !== "string" || Object.keys(x).length !== 2)
      throw Error("请按协议发送编号和一项内容");
    const job = jobs.get(x.id);
    if (!job) throw Error("收到未知或已结束的调用编号");
    if (typeof x.log === "string" && x.log.length <= 4096 && ++job.logs <= 64) {
      o.log?.(x.log);
      return;
    }
    if (job.waiting) throw Error("请等待上一条 HTTP 回答");
    if (job.op === "history" && ask(x.http)) {
      if (++job.requests > 512) throw Error("HTTP 次数过多，请缩小历史区间");
      void http(x.id, job, x.http);
      return;
    }
    if (typeof x.error === "string" && x.error && x.error.length <= 8192) {
      job.reject(Error(x.error));
    } else if ("result" in x) {
      if (job.op === "load" && x.result !== null) throw Error("装载成功请返回 null");
      if (job.op === "read" && (!Array.isArray(x.result) || x.result.length !== job.rows ||
        !x.result.every(r => Array.isArray(r) || (record(r) && typeof r.error === "string"))))
        throw Error("read 请为每条消息返回一组结果或错误");
      job.resolve(x.result);
    } else throw Error("请检查回答类型和长度");
    clearTimeout(job.timer);
    clearTimeout(job.deadline);
    jobs.delete(x.id);
    if (!jobs.size) watch();
  }

  const output = lines(proc.stdout, receive).catch(e => stop("沙箱协议错误：" + String(e).slice(0, 512)));
  // 正常退出时 EOF 和退出码可能先后到达，留出收取退出码的时间。
  const eof = output.then(() => {
    if (!reason) return setTimeout(() => stop("沙箱已关闭输出，请保持标准输出畅通"), 100);
  });
  const gone = proc.exited.then(async code => {
    clearTimeout(await eof);
    stop("沙箱自行退出，" + (proc.signalCode ?? "退出码 " + code));
    return reason;
  });
  watch();

  function call(op: string, a: unknown, rows?: number) {
    return new Promise<unknown>((resolve, reject) => {
      if (reason) throw Error(reason);
      const id = crypto.randomUUID();
      const deadline = op === "history"
        ? setTimeout(() => stop("history 超时，含 HTTP 等待最多 5 分钟，请缩小区间"), 300000)
        : undefined;
      jobs.set(id, { op, rows, resolve, reject, timer: budget(op), deadline, requests: 0, logs: 0, waiting: false });
      if (jobs.size === 1) watch();
      void send({ id, op, a });
    });
  }
  return {
    gone,
    async load(code) { await call("load", code) },
    history: a => call("history", a),
    live: a => call("live", a),
    forget(line) { void send({ forget: line }) },
    async read(a) {
      const groups = await call("read", a, a.texts.length) as unknown[];
      o.onRead?.(a, groups);
      return groups;
    },
    calc: a => call("calc", a),
    async close() { stop("沙箱已被关闭"); await gone },
  };
}
