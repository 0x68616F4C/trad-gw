import type { Feed, Item, Manifest, Span } from "../base";
import type { Menu } from "../menu";

// 开发版没有可比较的时间，沿用不同版本就切换的约定。
export function older(guest:string, running:string) {
  const stamp = /^\d{13}-/;
  return stamp.test(guest) && stamp.test(running) && guest < running;
}

export type Role = "agent" | "block" | "start" | "desk";
export type Hello = { as: Role; build: string; where?: string; block?: string; read?: boolean };
export type Id = string | number;
export type Open = { argv: string[]; label: string; beside?: string; side?: "right" | "below" };
export type State = { is: "off" | "filling" | "live" | "down" | "error"; last: number | null; why?: string; retryAt?: number; since?: number|null; covers?: Span[] };
export type Ask =
  | { do: "undo" }
  | { do: "find" }
  | { do: "settings" }
  | { do: "revoke"; name:string; host:string }
  | { do: "query" | "pick"; feed: Feed; from: number; to: number }
  | { do: "draft" | "start" | "stop"; name: string }
  | { do: "propose"; name: string; title: string; why: string; hosts: string[] }
  | { do: "write"; name: string; manifest: unknown; code: string }
  | { do: "show"; block?: string; menu?: Menu | null }
  | { do: "mark"; feed: Feed; at: number; text: string }
  | { do: "switch"; feed: Feed; on: boolean }
  | { do: "use"; sub: Id; feed: Feed; from: number }
  | { do: "more"; sub: Id; from: number }
  | { do: "drop"; sub: Id }
  | ({ do: "open" } & Open)
  | { do: "rollback"; name: string; n: number }
  | { do: "forget"; session: string }
  | { do: "setting"; key: string; value?: string }
  | { do: "seen"; where: string; here: boolean; visible: boolean };

export type Push =
  | { do:"colors"; red:boolean }
  | { do: "seen"; here: boolean; visible: boolean }
  | { do: "menu"; menu: Menu; changed: boolean }
  | { do: "past"; sub: Id; items: Item[]; covers: Span[] }
  | { do: "now"; sub: Id; items: Item[] }
  | { do: "state"; sub: Id; state: State }
  | { do: "marks"; feed: Feed; items: { at: number; text: string; session: string }[] }
  | ({ do: "open"; id: Id; block?: string } & Open)
  | { do: "close" | "front"; id: Id; where: string; block: string };

export type Block = { block: string; menu: Menu; where?: string; beside?: string; owner: string; version: number; here: boolean };
export type Found = {
  modules: {
    name: string; n: number | null; manifest?: Manifest; live: boolean; errors: string[];
    versions: { n: number; ok: boolean; at: number; live: boolean; hidden?: true }[]; // hidden：退回时收起的，不是检查没过
  }[];
  sessions: { session: string; marks: number }[];
  feeds: { feed: Feed; key: string; state: State; always: boolean; who: string[] }[];
  blocks: Block[];
  pick: { id: string; span: Span; feed: Feed } | null;
};
type Report = { n: number; ok: boolean; live: boolean; checks: {what:string; ok:boolean|null; say:string}[] };
type Results = {
  find: Found;
  settings: {permits:{name:string;host:string}[];kept:Feed[]};
  query: {items: Item[]; covers: Span[]; state: State; asOf: number|null; next: number|null};
  draft: (Report & {name:string; manifest:unknown; code:string; errors:string[]}) | null;
  propose: { ok:boolean; say:string };
  write: Report;
  show: { block: string; where: string; here: boolean };
  open: string;
  setting: string | null;
};
export type Result<K extends Ask["do"]> = K extends keyof Results ? Results[K] : true;

export const rights: Record<Ask["do"], readonly Role[]> = {
  find: ["agent","block","desk","start"], query: ["agent","block","desk","start"],
  draft: ["agent","block","desk","start"],
  propose: ["agent","start"], write: ["agent","start"], show: ["agent","start"],
  mark: ["agent","start"], switch: ["agent","start"],
  use: ["block"], drop: ["block"], more: ["block"], pick: ["block"], undo: ["block"],
  open: ["block","start"], setting: ["block","start"],
  settings: ["start"], revoke: ["start"],
  rollback: ["start"], stop: ["start"], start: ["start"], forget: ["start"], seen: ["desk"],
};

export function authorize(h: Hello, op: unknown): Ask["do"] {
  if (typeof op !== "string" || !Object.hasOwn(rights,op))
    throw Error("不支持这个操作，请用 find 查看现状，批准只能走系统认证");
  const key = op as Ask["do"];
  const roles = rights[key];
  if (!roles.includes(h.as) || (h.as === "agent" && h.read && roles.length !== 4))
    throw Error(`${h.as}${h.read ? "（只读）" : ""} 无权执行 ${key}，仅限 ${roles.join("、")} 的非只读连接`);
  return key;
}

export type Row = Record<string, unknown>;
export function row(x: unknown): Row {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("请发送一行 JSON 对象");
  return x as Row;
}
export function word(x: unknown, key: string, max = 256) {
  if (typeof x !== "string" || !x.trim() || x.length > max || x.includes("\0"))
    throw Error(`${key} 请填 1 到 ${max} 字的非空文字`);
  return x;
}
export function number(x: unknown, key: string) {
  if (typeof x !== "number" || !Number.isSafeInteger(x)) throw Error(key+" 请填安全整数");
  return x;
}
export function id(x: unknown): Id {
  return typeof x === "number" ? number(x,"id") : word(x,"id");
}
export function bool(x: unknown, key: string) {
  if (typeof x !== "boolean") throw Error(key+" 请填 true 或 false");
  return x;
}
export function strings(x: unknown, key: string) {
  if (!Array.isArray(x) || !x.length || !x.every(v=>typeof v==="string" && !v.includes("\0")))
    throw Error(key+" 请填非空文字数组");
  return x as string[];
}
export function opening(x: Row): Open {
  const argv = strings(x.argv,"argv");
  word(argv[0],"argv[0]",4096);
  if (x.side !== undefined && x.side !== "below" && x.side !== "right") throw Error("side 请填 below 或 right");
  return { argv, label:word(x.label,"label"), beside:x.beside===undefined?undefined:word(x.beside,"beside"), side:x.side };
}
export function hello(x: Row): Hello {
  const {as, build, where, block, read} = x;
  if (x.do !== "hello" || (as !== "agent" && as !== "block" && as !== "desk" && as !== "start"))
    throw Error("请先发 hello，as 填 agent、block、desk 或 start");
  return { as, build:word(build,"build"), where:where===undefined?undefined:word(where,"where"),
    block:block===undefined?undefined:word(block,"block"), read:read===undefined?false:bool(read,"read") };
}
