import { pipeline, Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { check, owner, target, type Gate, type Options } from "./gate.ts";

export type HttpAsk = { url: string; method?: "GET" | "POST"; headers?: Record<string,string>; body?: string };
export type HttpReply = { status: number; body: string };

function checkSize(headers: Headers) {
  let bytes = 0;
  for (const [key, value] of headers) {
    bytes += Buffer.byteLength(key) + Buffer.byteLength(value) + 4;
    if (bytes > 65536) throw Error("请将 HTTP 头缩到 64 KiB 内");
  }
}

function prepare({ method = "GET", body, headers = {} }: HttpAsk) {
  if (method !== "GET" && method !== "POST") throw Error("请求方法请用 GET 或 POST");
  if (body !== undefined && (method !== "POST" || typeof body !== "string"))
    throw Error("只有 POST 能带正文，请传文字");
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) throw Error("请求头请传键值对象");
  const safe = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (!/^[a-z0-9_-]+$/i.test(key) || typeof value !== "string" || /[\r\n\0]/.test(value) ||
        /^(host|connection|content-length|transfer-encoding|upgrade|te|trailer|proxy-.*)$/i.test(key))
      throw Error(`请删除不允许的请求头或检查文字值：${key}`);
    safe.set(key, value);
  }
  safe.set("accept-encoding", "gzip");
  checkSize(safe);
  return { method, body, headers: safe };
}

async function read(response: Response) {
  if (!response.body) return "";
  const encoding = response.headers.get("content-encoding")?.toLowerCase() || "identity";
  if (encoding !== "identity" && encoding !== "gzip") throw Error(`网站回了 ${encoding} 压缩，只认 gzip 和不压缩`);
  const decoder = new TextDecoder();
  let bytes = 0, body = "";
  // 自己一小块一小块解压，边解边数，压缩炸弹到上限就停。
  const source = encoding === "gzip"
    ? pipeline(Readable.fromWeb(response.body as never), createGunzip(), () => {})
    : response.body;
  for await (const chunk of source as AsyncIterable<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > 10e6) throw Error("响应超过 10 MB，请缩小查询范围");
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

type Task = { run(): Promise<void>; reject(error: unknown): void };
type Queue = { pending: Task[]; active: number; next: number; timer?: ReturnType<typeof setTimeout> };

export function requests({ dial, now = Date.now }: Options) {
  const queues = new Map<string, Queue>();
  const active=new Map<AbortController,{name:string;host:string}>();
  const stop = new AbortController();

  function pump(queue: Queue) {
    if (!queue.pending.length || queue.active >= 4 || queue.timer) return;
    const wait = queue.next - performance.now();
    if (wait > 0) {
      queue.timer = setTimeout(() => {
        queue.timer = undefined;
        pump(queue);
      }, Math.min(Math.ceil(wait), 2147483647));
      return;
    }
    const task = queue.pending.shift()!;
    queue.active++;
    queue.next = performance.now() + 120;
    void task.run().catch(task.reject).finally(() => {
      queue.active--;
      pump(queue);
    });
    pump(queue);
  }

  async function http(gate: Gate, ask: HttpAsk): Promise<HttpReply> {
    const url = check(gate, ask?.url, false);
    const init = prepare(ask);
    const queue: Queue = queues.get(url.hostname) ?? { pending: [], active: 0, next: 0 };
    queues.set(url.hostname, queue);
    const { promise, resolve, reject } = Promise.withResolvers<HttpReply>();
    let retries = 0;
    async function run() {
      stop.signal.throwIfAborted();
      check(gate, url.href, false);
      const limit = new AbortController();
      active.set(limit,{name:gate.module,host:url.hostname});
      const timeout = setTimeout(() => limit.abort(Error("请求超过 20 秒，请稍后再试")), 20000);
      const signal = AbortSignal.any([stop.signal, limit.signal]);
      try {
        const response = await fetch(target(url, dial), { ...init, decompress: false, redirect: "manual", signal });
        signal.throwIfAborted();
        const { status, headers } = response;
        checkSize(headers);
        if (status >= 300 && status < 400)
          throw Error(`拒绝跳转到 ${headers.get("location") ?? "未知地址"}，请在清单中使用最终地址`);
        if (status === 429 || status === 418) {
          const value = headers.get("retry-after");
          const wait = value && /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value ?? "") - now();
          queue.next = Math.max(queue.next, performance.now() + (Number.isFinite(wait) ? wait : 1000));
          if (retries++ < 3) {
            queue.pending.unshift({run,reject});
            return;
          }
        }
        const body = await read(response);
        signal.throwIfAborted();
        check(gate, url.href, false);
        resolve({ status, body });
      } catch (error) {
        signal.throwIfAborted();
        throw error;
      } finally {
        active.delete(limit);
        clearTimeout(timeout);
        limit.abort();
      }
    }
    queue.pending.push({run,reject});
    pump(queue);
    return promise;
  }
  function close() {
    stop.abort(Error("连接层已关闭，请重新打开"));
    for (const queue of queues.values()) {
      clearTimeout(queue.timer);
      for (const task of queue.pending) task.reject(stop.signal.reason);
      queue.pending.length = 0;
    }
    queues.clear();
  }
  function revoke(name:string,host:string){
    for(const [limit,site] of active)if(owner(site.name)===name&&site.host===host)limit.abort(Error("网站许可已收回，请重新申请"));
  }
  return { http, revoke, close };
}
