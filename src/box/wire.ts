export type HttpAsk = { url: string; method?: "GET" | "POST"; headers?: Record<string,string>; body?: string };
export type HttpReply = { status: number; body: string };

export function record(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

export function ask(x: unknown): x is HttpAsk {
  if (!record(x) || typeof x.url !== "string" || !x.url || x.url.length > 8192) return false;
  if (Object.keys(x).some(k => !["url","method","headers","body"].includes(k))) return false;
  if (x.method !== undefined && x.method !== "GET" && x.method !== "POST") return false;
  if (x.body !== undefined && (typeof x.body !== "string" || x.body.length > 1e6)) return false;
  return x.headers === undefined || (record(x.headers) && Object.keys(x.headers).length <= 64 &&
    Object.entries(x.headers).every(([k,v]) => k !== "__proto__" && k.length <= 256 && typeof v === "string" && v.length <= 8192));
}

// JSON.parse 也接受 1e999，深嵌套还会让后续处理栈溢出。
function check(x: unknown) {
  if (typeof x === "number" && !Number.isFinite(x)) throw Error("请只返回有限数值");
  // JSON.parse 得到的数组只有连续下标，盘口每档都可以省去枚举键。
  if (Array.isArray(x)) {
    for (let i = 0; i < x.length; i++) check(x[i]);
  } else if (x && typeof x === "object") {
    for (const key in x) {
      if (key === "__proto__") throw Error("请换掉 __proto__ 字段");
      check((x as Record<string,unknown>)[key]);
    }
  }
}

// 短小的括号和逗号也能展开成大量对象，分配前先限制深度和规模。
function parse(bytes: Uint8Array, decoder: TextDecoder): unknown {
  let depth = 0, parts = 0, quoted = false;
  const text = decoder.decode(bytes);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted && c === "\\") { i++; continue }
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "[" || c === "{") {
      if (++depth > 64) throw Error("结果嵌套过深，请减少层数");
      parts++;
    } else if (c === "]" || c === "}") depth--;
    else if (c === ",") parts++;
    if (parts > 1e6) throw Error("结果过大，请分批返回");
  }
  const value: unknown = JSON.parse(text);
  check(value);
  return value;
}

export async function lines(stream: ReadableStream<Uint8Array>, receive: (value: unknown) => void) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buf = Buffer.allocUnsafe(4096), size = 0, count = 0;
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end < 0 ? chunk.length : end);
      if (size + part.length > 16e6) throw Error("输出过大，请把每行限制在 16 MB 内");
      if (size + part.length > buf.length) {
        const next = Buffer.allocUnsafe(Math.max(size + part.length, buf.length * 2));
        buf.copy(next, 0, 0, size);
        buf = next;
      }
      buf.set(part, size);
      size += part.length;
      if (end < 0) break;
      receive(parse(buf.subarray(0, size), decoder));
      if (buf.length > 1e6) buf = Buffer.allocUnsafe(4096);
      size = 0;
      start = end + 1;
      if (++count % 64 === 0) await Bun.sleep(1);
    }
  }
  if (size) throw Error("只写了半行，请检查模块是否提前退出");
}
