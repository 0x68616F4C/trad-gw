// 全网关共用的样子。只有类型，不做事。改这里要先改 docs/build.md。

/** 一份数据的设置，比如 { symbol: "BTC-USDT", period: "1h" } */
export type Params = Record<string, string | number | boolean>;

/** 一份数据：哪个模块、哪样产出、什么设置。算出来的多一项 from：用哪几份算的 */
export type Feed = { module: string; output: string; params: Params; from?: Record<string, Feed> };

/**
 * 一条数据。
 * at：它说的那段时间的开始。known：外面最早什么时候能知道它。都是毫秒，UTC。
 * id：同一个 at 会有好几条的种类（成交、爆仓）才有。
 * final：false 表示还没走完，只放内存，不存盘。不写就是走完了。
 */
export type Item = { at: number; known: number; id?: string; v: Record<string, unknown>; final?: boolean };

/** 一段时间，左闭右开，毫秒 */
export type Span = [from: number, to: number];

/** 模块的清单 */
export type Manifest = {
  name: string;
  title: string;
  about: string;
  /** 取数据的模块才有。http 是“域名/路径”，路径可以用 * 结尾；socket 是域名 */
  goes?: { http: string[]; socket: string[] };
  /** 算的模块才有。before：往前多给几条 */
  needs?: Record<string, { kind: string; before?: number }>;
  /** 取数按顺序匹配，* 是非空币名，值为计价。 */
  symbols?: Record<string, string>;
  gives: Record<string, Output>;
};

export type Output = {
  title?: string;
  kind: string;
  /** socket：长连接。{ every }：隔多少毫秒取一次。不写：只有过去的。算的模块不用写 */
  live?: "socket" | { every: number };
  /** 不写或 true 可补历史，false 不可补，recent 只能在接通时取最近一段 */
  past?: boolean | "recent";
  /** 价格默认计价，计算默认继承输入，“币”表示币名。带周期的写全，比如“% / 8 小时” */
  unit?: string;
  params: Record<string, ParamSpec>;
  /** 上线前拿什么设置去试，比如 { symbol: "BTC-USDT", period: "1h" } */
  try?: Params;
};

/** 一个设置能填什么：任意文字、任意数、几个里选一个。带默认值的可以不填 */
export type ParamSpec = "text" | "number" | (string | number)[] | { type: "text" | "number"; default: string | number } | { oneOf: (string | number)[]; default: string | number };
