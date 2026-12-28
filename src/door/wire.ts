import { row, type Row } from "./protocol";

function check(x: unknown, depth = 0) {
  if (depth > 64) throw Error("消息嵌套超过 64 层，请减少输入层数");
  if (typeof x === "number" && !Number.isFinite(x)) throw Error("请只发送有限数字");
  if (!x || typeof x !== "object") return;
  for (const k in x) {
    if (k === "__proto__") throw Error("请移除 __proto__ 字段");
    check((x as Row)[k],depth+1);
  }
}

export function lines(limit: number, receive: (x: Row) => void) {
  const decoder = new TextDecoder("utf8", {fatal:true});
  let buf = Buffer.allocUnsafe(4096), used = 0;
  return (chunk: Buffer) => {
    for (let pos = 0; pos < chunk.length;) {
      const end = chunk.indexOf(10,pos);
      const part = chunk.subarray(pos,end < 0 ? chunk.length : end);
      const size = used+part.length;
      if (size > limit) throw Error("消息过长，请拆成小批发送");
      if (size > buf.length) {
        const next = Buffer.allocUnsafe(Math.min(limit,Math.max(size,buf.length*2)));
        buf.copy(next,0,0,used);
        buf = next;
      }
      buf.set(part,used);
      used = size;
      if (end < 0) return;
      const text = decoder.decode(buf.subarray(0,used));
      used = 0;
      if (buf.length > 65536) buf = Buffer.allocUnsafe(4096);
      const message = row(JSON.parse(text));
      check(message);
      receive(message);
      pos = end+1;
    }
  };
}

// 未动笔的快照可以替换。写到一半的 JSON 必须先补完，不能把下一行接在它后面。
export function outbox(write: (b: Buffer) => number, fail: () => void) {
  type Packet = { data: Buffer; started?: () => void };
  let tail: Buffer | undefined, bytes = 0, stopped = false, blocked = false;
  const queue = new Map<string | symbol, Packet>();
  function drain() {
    blocked = false;
    while (!stopped) {
      const entry = queue.entries().next().value;
      const data = tail ?? entry?.[1].data;
      if (!data) return;
      const n = write(data);
      if (n < 0) return stop();
      // 写入零字节仍可合并。写出第一个字节后这批数据就固定了。
      if (n > 0) {
        if (!tail && entry) {
          queue.delete(entry[0]);
          entry[1].started?.();
        }
        bytes -= n;
        tail = n < data.length ? data.subarray(n) : undefined;
      }
      if (n < data.length) {
        blocked = true;
        return;
      }
    }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    queue.clear();
    tail = undefined;
    bytes = 0;
    fail();
  }
  function send(value: object, key: string | symbol = Symbol(), started?: () => void) {
    if (stopped) return;
    const data = Buffer.from(JSON.stringify(value)+"\n");
    bytes += data.length - (queue.get(key)?.data.length ?? 0);
    queue.set(key,{data,started});
    if (bytes > 16*1024**2 || queue.size > 128) return stop();
    if (!blocked) drain();
  }
  function discard(prefix: string) {
    for (const [key,b] of queue) if (typeof key==="string" && key.startsWith(prefix)) {
      queue.delete(key);
      bytes -= b.data.length;
    }
  }
  return { send, drain, discard, get bytes() { return bytes; } };
}
