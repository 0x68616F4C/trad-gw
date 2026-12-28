import { check, target, type Gate, type Options } from "./gate.ts";

export type Say = { url: string; join?: string; leave?: string; ping?: string };
export type On = {
  text(line: string, epoch: number, text: string): void;
  up(line: string, epoch: number): void;
  down(line: string, why: string, retryAt: number): void;
};
export type Joined = { again(): void; leave(): void };
type Sub = { gate: Gate; say: Say; on: On };

export function lines({ dial, now = Date.now }: Options) {
  const pool = new Map<string, ReturnType<typeof create>>();
  let serial = 0;

  function create(key: string) {
    const line = String(++serial);
    const subs = new Set<Sub>();
    const sent = new Set<string>();
    let ws: WebSocket | undefined;
    let epoch = 0, delay = 1000, retry = 0, idle = Infinity;
    let last = now(), tick = last, pinged = false;
    const first = (): Sub | undefined => subs.values().next().value;
    const ready = () => ws?.readyState === WebSocket.OPEN;

    function drop() {
      sent.clear();
      const old = ws;
      ws = undefined;
      old?.terminate();
    }
    function close() {
      clearInterval(timer);
      pool.delete(key);
      subs.clear();
      drop();
    }
    function fail(why: string) {
      drop();
      retry = now() + delay;
      delay = Math.min(delay * 2, 30000);
      for (const sub of [...subs]) sub.on.down(line, why, retry);
    }
    function send(text?: string) {
      if (text !== undefined && ready()) ws!.send(text);
    }
    function subscribe({ say, on }: Sub) {
      if (say.join !== undefined && !sent.has(say.join)) {
        send(say.join);
        sent.add(say.join);
      }
      on.up(line, epoch);
    }
    function connect() {
      let sock: WebSocket;
      try {
        for (const sub of subs) check(sub.gate, sub.say.url, true);
        last = tick = now();
        pinged = false;
        sock = ws = new WebSocket(target(new URL(first()!.say.url), dial));
      } catch (error) {
        fail(String(error));
        return;
      }
      sock.onopen = () => {
        if (ws !== sock) return;
        epoch++;
        last = now();
        delay = 1000;
        for (const sub of [...subs]) {
          if (!subs.has(sub)) continue;
          subscribe(sub);
        }
      };
      sock.onmessage = ({ data }) => {
        if (ws !== sock) return;
        if (typeof data !== "string" || Buffer.byteLength(data) > 4 * 1024 ** 2)
          return fail("请让服务端只发不超过 4 MB 的文字");
        last = now();
        pinged = false;
        first()?.on.text(line, epoch, data);
      };
      sock.onerror = () => { if (ws === sock) fail("连接失败，请检查地址和网络") };
      sock.onclose = e => { if (ws === sock) fail(`连接已断开（${e.code}），将自动重试`) };
    }
    const timer = setInterval(() => {
      const time = now(), jump = time - tick;
      tick = time;
      if (!subs.size) {
        if (time >= idle) close();
      } else if (!ws) {
        if (time >= retry) connect();
      } else if (jump > 5000 || jump < -1000) fail("系统时钟跳变，将重新连接");
      else if (time - last >= 45000) fail("45 秒未收到消息，将重新连接");
      else if (ready() && !pinged && time - last >= 20000) {
        pinged = true;
        const ping = first()?.say.ping;
        if (ping) send(ping);
        else ws.ping();
      }
    }, 100);

    function add(sub: Sub): Joined {
      subs.add(sub);
      idle = Infinity;
      if (ready()) subscribe(sub);
      else if (!ws && now() >= retry) connect();
      return {
        leave() {
          if (!subs.delete(sub)) return;
          if (![...subs].some(other => other.say.join === sub.say.join)) {
            if (sub.say.join !== undefined) sent.delete(sub.say.join);
            send(sub.say.leave);
          }
          if (!subs.size) idle = now() + 5000;
        },
        again() {
          if (!subs.has(sub)) return;
          check(sub.gate, sub.say.url, true);
          send(sub.say.leave);
          send(sub.say.join);
        }
      };
    }
    return { add, close };
  }

  function join(gate: Gate, say: Say, on: On) {
    const url = check(gate, say?.url, true);
    for (const value of [say.join, say.leave, say.ping])
      if (value !== undefined && typeof value !== "string") throw Error("请用文字订阅、退订和发送心跳");
    const key = JSON.stringify([gate.module, url.href]);
    if (!pool.has(key)) pool.set(key, create(key));
    return pool.get(key)!.add({ gate, say: { ...say }, on });
  }
  return { join, close() { for (const line of pool.values()) line.close() } };
}
