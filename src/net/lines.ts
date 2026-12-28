import { owner, check, target, type Gate, type Options } from "./gate.ts";

export type Say = { url: string; join?: string; leave?: string; ping?: string };
export type On = {
  pong?(line: string, epoch: number): void;
  text(line: string, epoch: number, text: string): void;
  up(line: string, epoch: number): void;
  down(line: string, why: string, retryAt: number): void;
};
export type Joined = { again(): void; leave(immediate?: boolean): void };
type Sub = { gate: Gate; say: Say; on: On };

export function lines({ dial, now = Date.now }: Options) {
  const pool = new Map<string, ReturnType<typeof create>>();
  let serial = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  function sweep() {
    const time = now();
    for (const line of pool.values()) line.checkTime(time);
  }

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
      pool.delete(key);
      if (!pool.size) {
        clearInterval(timer);
        timer = undefined;
      }
      subs.clear();
      drop();
    }
    function fail(why: string) {
      drop();
      retry = now() + delay;
      delay = Math.min(delay * 2, 30000);
      for (const sub of [...subs]) if (subs.has(sub)) sub.on.down(line, why, retry);
    }
    function send(text?: string) {
      if (text !== undefined && ready()) ws!.send(text);
    }
    function permitted({ gate, say }: Sub) {
      try { check(gate,say.url,true); return true }
      catch (error) { fail(String(error)); return false }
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
          if (!permitted(sub)) return;
          subscribe(sub);
        }
      };
      function heard() {
        if (ws !== sock) return false;
        const time = now();
        // 睡醒后积压的消息可能先于秒表到达。
        if (jumped(time)) {
          fail("系统时钟跳变，将重新连接");
          return false;
        }
        last = time;
        pinged = false;
        return true;
      }
      sock.addEventListener("pong", () => {
        if (heard()) first()?.on.pong?.(line, epoch);
      });
      sock.onmessage = ({ data }) => {
        if (ws !== sock) return;
        // 连接按模块和地址共用，只向接收者核对一次，避免每条消息重复查许可表。
        const receiver = first();
        if (!receiver || !permitted(receiver)) return;
        if (typeof data !== "string" || Buffer.byteLength(data) > 4 * 1024 ** 2)
          return fail("请让服务端只发不超过 4 MB 的文字");
        if (heard()) receiver.on.text(line, epoch, data);
      };
      sock.onerror = () => { if (ws === sock) fail("连接失败，请检查地址和网络") };
      sock.onclose = e => { if (ws === sock) fail(`连接已断开（${e.code}），将自动重试`) };
    }
    function jumped(time: number) {
      return time - tick > 5000 || time - tick < -1000;
    }
    function checkTime(time: number) {
      const reset = jumped(time);
      const jump = time - tick;
      tick = time;
      if (jump < 0) {
        idle += jump;
        if (!ws) retry += jump;
      }
      if (!subs.size) {
        if (time >= idle) close();
      } else if (!ws) {
        if (time >= retry) connect();
      } else if (reset) fail("系统时钟跳变，将重新连接");
      else if (time - last >= 45000) fail("45 秒未收到消息，将重新连接");
      else if (ready() && !pinged && time - last >= 20000) {
        pinged = true;
        if (!permitted(first()!)) return;
        const ping = first()!.say.ping;
        if (ping) send(ping);
        else ws.ping();
      }
    }

    function add(sub: Sub): Joined {
      subs.add(sub);
      idle = Infinity;
      if (ready()) subscribe(sub);
      else if (!ws && now() >= retry) connect();
      return {
        leave(immediate = false) {
          if (!subs.delete(sub)) return;
          if (![...subs].some(other => other.say.join === sub.say.join)) {
            if (sub.say.join !== undefined) sent.delete(sub.say.join);
            if (ready() && permitted(sub)) send(sub.say.leave);
          }
          if (!subs.size && immediate) close();
          else if (!subs.size) idle = now() + 5000;
        },
        again() {
          if (!subs.has(sub)) return;
          check(sub.gate, sub.say.url, true);
          send(sub.say.leave);
          send(sub.say.join);
        }
      };
    }
    return { add, close, checkTime };
  }

  function join(gate: Gate, say: Say, on: On) {
    if (say?.url?.length > 8192) throw Error("请把长连接网址缩到 8192 字符内");
    const url = check(gate, say?.url, true);
    for (const value of [say.join, say.leave, say.ping])
      if (value !== undefined && (typeof value !== "string" || Buffer.byteLength(value) > 4 * 1024 ** 2))
        throw Error("请用不超过 4 MB 的文字订阅、退订和发送心跳");
    const key = JSON.stringify([gate.module, url.href]);
    if (!pool.has(key)) pool.set(key, create(key));
    timer ??= setInterval(sweep,1000);
    return pool.get(key)!.add({ gate, say: { ...say }, on });
  }
  function revoke(name:string,host:string) {
    for(const [key,line] of pool){
      const [module,url]=JSON.parse(key);
      if(owner(module)===name&&new URL(url).hostname===host)line.close();
    }
  }
  return { join, revoke, close() { for (const line of pool.values()) line.close() } };
}
