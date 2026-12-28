import { runInNewContext } from "node:vm";
import { AsyncLocalStorage } from "node:async_hooks";

type Call = { id: string; op: string; a: { now?: number; texts: string[]; epoch: number; line: string } };
const current = new AsyncLocalStorage<Call>();
const pending = new Map<string, (reply: string) => void>();

function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function request(text: string): Promise<string> {
  const call = current.getStore();
  if (!call || call.op !== "history" || pending.has(call.id) || typeof text !== "string")
    return Promise.resolve('{"error":"请在 history 里逐次等待 HTTP 回答"}');
  const id = call.id;
  return new Promise(resolve => {
    pending.set(id, resolve);
    send({ id, http: JSON.parse(text) });
  });
}

function log(text: string) {
  const call = current.getStore();
  if (call && typeof text === "string") send({ id: call.id, log: text.slice(0,4096) });
}

// 系统沙箱负责权限。独立的全局对象让模块改原型时不影响协议，桥接只传字符串。
function realm() {
  return runInNewContext(`"use strict";
    (now, print, request) => {
      const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
      const {parse, stringify} = JSON;
      const log = (...xs) => print(xs.map(String).join(" "));
      globalThis.console = {log, info:log, warn:log, error:log, debug:log};
      globalThis.Temporal = globalThis.ShadowRealm = globalThis.Intl = undefined;
      Math.random = () => { throw Error("请用确定的输入计算，不能用随机数") };
      const Clock = Date;
      globalThis.Date = new Proxy(Clock, {
        apply: () => new Clock(now()).toString(),
        construct: (_, a) => Reflect.construct(Clock, a.length ? a : [now()])
      });
      Clock.now = () => now();
      Clock.prototype.constructor = Date;
      const fetchBody = async (url, options, json) => {
        const site = Error();
        const ask = typeof url === "string" ? {...options, url} : url;
        const r = parse(await request(stringify(ask)));
        if (r.error || !(r.status >= 200 && r.status < 300)) {
          site.message = "HTTP " + (r.error || r.status) + "，请检查请求 " + ask.url;
          throw site;
        }
        if (!json) return r.body;
        try { return parse(r.body) } catch {
          site.message = "HTTP 正文不是 JSON，请检查接口 " + ask.url;
          throw site;
        }
      };
      const gw = {
        json: (url, options) => fetchBody(url, options, true),
        text: (url, options) => fetchBody(url, options, false)
      };
      return {parse, gw, memory: () => Object.create(null), load: code => new AsyncFunction(code)()};
    }`, Object.create(null))(
      () => current.getStore()?.a.now ?? 0, log, request,
    ) as {
      parse(text: string): Call["a"];
      gw: object;
      memory(): object;
      load(code: string): Promise<unknown>;
    };
}

let source = "";
function message(e: unknown) {
  try {
    return describe(e);
  } catch {
    return "模块抛出了无法读取的错误，请用 throw Error(说明)";
  }
}

function describe(e: unknown) {
  const stack = e && typeof e === "object" && "stack" in e ? String(e.stack) : "";
  const line = /(?:%3Canonymous%3E:|<parse> \(:)(\d+)/.exec(stack)?.[1];
  // AsyncFunction 自带两行函数头。无栈的返回值错误只能定位到函数定义。
  let where = "模块：";
  if (line) where = "模块第 " + Math.max(1, Number(line) - 2) + " 行：";
  else {
    const op = current.getStore()?.op;
    const fn = op && op !== "load" && moduleValue?.[op];
    if (typeof fn === "function") {
      const start = source.indexOf(Function.prototype.toString.call(fn));
      if (start >= 0) where = "模块第 " + source.slice(0, start).split("\n").length + " 行定义的 " + op + "：";
    }
  }
  return where + String(e).slice(0, 4000);
}

function result(value: unknown) {
  if (typeof value === "string" && value.length > 16e6) throw Error("结果过大，请缩小一次返回的数据量");
  const copy: unknown = structuredClone(value);
  // 在批量 read 的单条边界就拒绝无效数值，防止被 JSON 转成 null。
  const text = JSON.stringify(copy, (key, v: unknown) => {
    if (key === "__proto__") throw Error("请换掉 __proto__ 字段");
    if (v instanceof Number) v = v.valueOf();
    if (typeof v === "number" && !Number.isFinite(v)) throw Error("出现 NaN 或 Infinity，请检查输入和除数");
    return v;
  });
  if (text === undefined) throw Error("请返回能写成 JSON 的结果");
  if (text.length > 16e6) throw Error("结果过大，请缩小一次返回的数据量");
  return copy;
}

const memories = new Map<string, {epoch: number; mem: object}>();
let env: ReturnType<typeof realm>;
let moduleValue: Record<string, unknown>;

async function execute({ op, a }: Call) {
  if (op === "load") {
    const next = realm();
    const value = await next.load(String(a));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("请返回一个含模块函数的对象");
    source = String(a);
    env = next;
    moduleValue = value as Record<string, unknown>;
    memories.clear();
    return null;
  }
  const fn = moduleValue?.[op];
  if (typeof fn !== "function") throw Error("请在模块里提供 " + op + " 函数");
  if (op !== "read") {
    const input = env.parse(JSON.stringify(a));
    return result(await fn.call(moduleValue, input, op === "history" ? env.gw : undefined));
  }
  let state = memories.get(a.line);
  if (!state || state.epoch !== a.epoch) {
    state = {epoch: a.epoch, mem: env.memory()};
    memories.set(a.line, state);
  }
  const rows: unknown[] = [];
  for (const text of a.texts) {
    try {
      const row = result(await fn.call(moduleValue, text, state.mem));
      if (!Array.isArray(row)) throw Error("请让 read 返回数组");
      rows.push(row);
    } catch (e) {
      rows.push({ error: "第 " + (rows.length + 1) + " 条：" + message(e) });
    }
  }
  return rows;
}

async function handle(call: Call) {
  try {
    const value = await execute(call);
    send({id: call.id, result: value});
  } catch (e) {
    send({id: call.id, error: message(e)});
  }
}

// 同一批尚未处理完时，后到的 read 不能抢先更新 mem。
let reading = Promise.resolve();
let rest = "";
const decoder = new TextDecoder();
for await (const bytes of Bun.stdin.stream()) {
  const lines = (rest + decoder.decode(bytes, {stream: true})).split("\n");
  rest = lines.pop()!;
  for (const line of lines) {
    const msg = JSON.parse(line);
    if ("reply" in msg) {
      const done = pending.get(msg.id);
      pending.delete(msg.id);
      done?.(JSON.stringify(msg.reply));
    } else if (typeof msg.forget === "string") {
      reading = reading.then(() => {
        memories.delete(msg.forget);
      });
    } else if (msg.op === "read") {
      reading = reading.then(() => current.run(msg, handle, msg));
    } else void current.run(msg, handle, msg);
  }
}
