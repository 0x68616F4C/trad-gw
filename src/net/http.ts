import { setTimeout as sleep } from "node:timers/promises";
import { check, target, type Gate, type Options } from "./gate.ts";

export type HttpAsk = { url: string; method?: "GET" | "POST"; headers?: Record<string,string>; body?: string };
export type HttpReply = { status: number; body: string };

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
  return { method, body, headers: safe };
}

async function read(response: Response) {
  if (!response.body) return "";
  const decoder = new TextDecoder();
  let bytes = 0, body = "";
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 10 * 1024 ** 2) throw Error("响应超过 10 MB，请缩小查询范围");
    body += decoder.decode(chunk, { stream: true });
  }
  return body + decoder.decode();
}

type Queue = { tail: Promise<void>; next: number };

export function requests({ dial, now = Date.now }: Options) {
  const queues = new Map<string, Queue>();
  const stop = new AbortController();

  async function http(gate: Gate, ask: HttpAsk): Promise<HttpReply> {
    const url = check(gate, ask?.url, false);
    const init = prepare(ask);
    const queue = queues.get(url.hostname) ?? { tail: Promise.resolve(), next: 0 };
    queues.set(url.hostname, queue);
    const job = queue.tail.then(async () => {
      for (let attempt = 0; ; attempt++) {
        while (queue.next > now()) {
          await sleep(Math.min(queue.next - now(), 1000), undefined, { signal: stop.signal });
        }
        stop.signal.throwIfAborted();
        check(gate, url.href, false);
        const start = now();
        queue.next = start + 120;
        const limit = new AbortController();
        const timeout = setInterval(() => {
          if (now() - start >= 20000) limit.abort(Error("请求超过 20 秒，请稍后再试"));
        }, 100);
        const signal = AbortSignal.any([stop.signal, limit.signal]);
        try {
          const response = await fetch(target(url, dial), { ...init, redirect: "manual", signal });
          const { status, headers } = response;
          if (status >= 300 && status < 400)
            throw Error(`拒绝跳转到 ${headers.get("location") ?? "未知地址"}，请在清单中使用最终地址`);
          if (status === 429 || status === 418) {
            const value = headers.get("retry-after");
            const until = value && /^\d+(\.\d+)?$/.test(value) ? now() + Number(value) * 1000 : Date.parse(value ?? "");
            queue.next = Math.max(queue.next, Number.isFinite(until) ? until : now() + 1000);
            if (attempt < 3) continue;
          }
          return { status, body: await read(response) };
        } catch (error) {
          signal.throwIfAborted();
          throw error;
        } finally {
          clearInterval(timeout);
          limit.abort();
        }
      }
    });
    queue.tail = job.then(() => {}, () => {});
    return job;
  }
  return { http, close() { stop.abort(Error("连接层已关闭，请重新打开")) } };
}
