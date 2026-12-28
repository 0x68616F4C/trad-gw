import { isIP } from "node:net";
import { cleanParams, type Feed, type Manifest, type Output, type Params, type ParamSpec } from "../base/index";
import { kind, spanOf, units, needsSymbol, type Lookup } from "../kinds/index";
import type { Store } from "../store/index";

type Proposal = { name: string; title: string; hosts: string[]; why: string };
export type Approver = (ask: Omit<Proposal, "name"> & { module: string }) => Promise<"yes" | "no" | "cannot">;

function nameOf(name: string) {
  if (typeof name !== "string" || !/^[a-z0-9-]+$/.test(name)) {
    throw Error(`模块名 ${name} 请只用小写字母、数字和 -`);
  }
}
function host(value: unknown): string {
  if (
    typeof value !== "string" || value.length > 253 || !value.includes(".") ||
    !value.split(".").every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
    value.endsWith(".localhost") || isIP(value) || !URL.canParse("https://" + value) ||
    new URL("https://" + value).hostname !== value
  ) {
    throw Error(`请填完整小写域名，不能用 IP、端口或路径：${value}`);
  }
  return value;
}
function label(value: unknown, key: string) {
  if (typeof value !== "string" || !value.trim() || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(value)) {
    throw Error(`请给 ${key} 填一行非空文字`);
  }
}

export function proposals(store: Store, approve: Approver, signal: AbortSignal) {
  const expired = { ok: false, say: "内核已关闭，请重新申请批准" };
  let tail = Promise.resolve();
  return async (who: string, p: Proposal, denied = "用户没有同意，请停止提交") => {
    try {
      if (signal.aborted) return expired;
      nameOf(p.name);
      label(p.title, "title");
      label(p.why, "why");
      if (!Array.isArray(p.hosts) || !p.hosts.length) throw Error("请在 hosts 中列出要访问的域名");
      const hosts = [...new Set(p.hosts.map(host))];
      if (hosts.length > 5) return { ok: false, say: "每次最多 5 个，请分开申请" };
      const { name: module, title, why } = p;
      const ready = { ok: true, say: "这些网站已经获批，可以提交模块" };
      const missing = () => {
        const allowed = new Set(store.permits(module).map((p) => p.host));
        return hosts.filter((h) => !allowed.has(h));
      };
      if (!missing().length) return ready;
      const answer = tail.then(async () => {
        // 排队期间前一个窗口可能已经批准了部分域名。
        if (signal.aborted) return expired;
        const fresh = missing();
        if (!fresh.length) return ready;
        const reply = await approve({ module, title, why, hosts: [...fresh] }).catch(() => "cannot");
        if (signal.aborted) return expired;
        if (reply === "no") {
          store.event(who, `拒绝 ${module} 访问 ${fresh.join("、")}`);
          return { ok: false, say: denied };
        }
        if (reply !== "yes") return { ok: false, say: "无法弹出批准窗口，请在本机重新申请" };
        for (const domain of fresh) store.permit(module, domain);
        const say = `批准 ${module} 访问 ${fresh.join("、")}`;
        store.event(who, say);
        return { ok: true, say: "已" + say };
      });
      tail = answer.then(() => {}, () => {});
      return await answer;
    } catch (e) {
      return { ok: false, say: String(e) };
    }
  };
}

function object(x: unknown, path: string, keys?: string[]): asserts x is Record<string, unknown> {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error(`${path} 请填对象`);
  for (const k of Object.keys(x)) {
    if (!k || k === "__proto__" || (keys && !keys.includes(k))) throw Error(`请移除 ${path}.${k}`);
  }
}
function choices(x: unknown): x is (string | number)[] {
  return Array.isArray(x) && x.length > 0 && x.every((v) => typeof v === "string" || Number.isFinite(v));
}
function param(x: unknown, path: string): asserts x is ParamSpec {
  if (x === "text" || x === "number" || choices(x)) return;
  object(x, path, ["type", "oneOf", "default"]);
  if (
    "oneOf" in x
      ? !("type" in x) && choices(x.oneOf) && x.oneOf.includes(x.default as string | number)
      : x.type === "text"
      ? typeof x.default === "string"
      : x.type === "number" && Number.isFinite(x.default)
  ) return;
  throw Error(`${path} 请填 text、number、非空选项数组，或带合法 default 的 type / oneOf`);
}
function output(x: unknown, path: string, calc: boolean): asserts x is Output {
  object(x, path, ["kind", "params", "try", "past", "live", "unit", "title"]);
  const k = typeof x.kind === "string" && kind(x.kind);
  if (!k) throw Error(`${path}.kind 不认识 ${x.kind}，请使用已登记的种类`);
  if (x.title !== undefined) label(x.title, path + ".title");
  if (x.unit !== undefined) label(x.unit, path + ".unit");
  if (x.past !== undefined && typeof x.past !== "boolean" && x.past !== "recent")
    throw Error(path + ".past 请填 true、false 或 recent");
  if (calc && x.live !== undefined) throw Error(path + " 是计算结果，请移除 live");
  if (!calc && x.past === false && !x.live) throw Error(path + " 不提供历史，请声明 live");
  if (x.live !== undefined && x.live !== "socket") {
    object(x.live, path + ".live", ["every"]);
    if (!Number.isSafeInteger(x.live.every) || Number(x.live.every) <= 0) {
      throw Error(path + ".live.every 请填正整数毫秒");
    }
  }
  object(x.params, path + ".params");
  for (const [key, v] of Object.entries(x.params)) param(v, path + ".params." + key);
  object(x.try, path + ".try");
  const params = cleanParams(x.params as Output["params"], x.try as Params);
  if ((k.span === "period" || (k.span === "optional" && "period" in params)) && !spanOf(k, params)) {
    throw Error(path + ".try.period 请填固定周期，如 1m、1h");
  }
}

export function validate(name: string, x: unknown, allowed: ReadonlySet<string>): asserts x is Manifest {
  nameOf(name);
  object(x, "manifest", ["name", "title", "about", "goes", "needs", "gives", "symbols"]);
  if (name !== x.name) throw Error(`manifest.name 是 ${x.name}，请改成 ${name}`);
  label(x.title, "title");
  if (typeof x.about !== "string") throw Error("about 请填文字说明");
  if (("needs" in x) === ("goes" in x)) throw Error("计算模块只写 needs，取数模块只写 goes，不能兼有");
  if (x.symbols !== undefined) {
    if ("needs" in x) throw Error("计算模块请移除 symbols");
    object(x.symbols, "symbols");
    for (const [pattern, quote] of Object.entries(x.symbols)) {
      label(pattern, "symbols 的品种格式");
      if (pattern.split("*").length !== 2) throw Error("symbols." + pattern + " 请用一个 * 表示币名");
      label(quote, "symbols." + pattern + " 的计价");
    }
  }
  if ("goes" in x) {
    object(x.goes, "goes", ["http", "socket"]);
    const { http, socket } = x.goes;
    if (!Array.isArray(http) || !Array.isArray(socket)) throw Error("goes.http 和 goes.socket 请填数组");
    const domains = socket.map(host);
    for (const rule of http) {
      if (typeof rule !== "string" || !/^[^/]+\/[^*?#\s\\]*\*?$/.test(rule)) {
        throw Error(`goes.http 的 ${rule} 请写成 域名/路径，* 只能在最后`);
      }
      domains.push(host(rule.split("/")[0]));
    }
    for (const h of domains) {
      if (!allowed.has(h)) throw Error(`请先用 propose 申请 ${name} 访问 ${h} 的许可`);
    }
  } else {
    object(x.needs, "needs");
    if (!Object.keys(x.needs).length) throw Error("needs 请至少声明一个输入");
    for (const [key, v] of Object.entries(x.needs)) {
      object(v, "needs." + key, ["kind", "before"]);
      if (typeof v.kind !== "string" || !kind(v.kind)) throw Error(`needs.${key}.kind 请换掉未知种类 ${v.kind}`);
      if (v.before !== undefined && (!Number.isSafeInteger(v.before) || Number(v.before) < 0)) {
        throw Error(`needs.${key}.before 请填非负整数`);
      }
    }
  }
  object(x.gives, "gives");
  if (!Object.keys(x.gives).length) throw Error("gives 请至少声明一种产出");
  for (const [key, v] of Object.entries(x.gives)) {
    output(v, "gives." + key, !!x.needs);
    if (x.needs) continue;
    const params = cleanParams(v.params, v.try!);
    const resolve = (params: Params) => units({ module: name, output: key, params }, () => x as Manifest);
    resolve(params);
    for (const symbol of fixed(v)) resolve({ ...params, symbol });
  }
}

function fixed(out: Output) {
  const s = out.params.symbol;
  return Array.isArray(s) ? s : typeof s === "object" && "oneOf" in s ? s.oneOf : [];
}

function unchanged(old: Manifest, next: Manifest, key: string, params: Params, lookup: Lookup, from?: Feed["from"]) {
  const feed = { module: old.name, output: key, params, from };
  const read = (m: Manifest) => units(feed, name => name === m.name ? m : lookup(name));
  const a = read(old), b = read(next);
  return a.unit === b.unit && a.quote === b.quote && a.coin === b.coin;
}

function history(old: Manifest, next: Manifest, key: string, lookup: Lookup) {
  const out = old.gives[key]!;
  if (out.kind !== next.gives[key]!.kind) return false;
  if (!out.params.symbol || !needsSymbol(out)) return unchanged(old, next, key, out.try!, lookup);
  const symbols = new Set(fixed(out));
  if (!symbols.size) {
    // 每个旧格式都要保留；新格式若抢先匹配旧品种，也要核对交集。
    for (const a of Object.keys(old.symbols ?? {})) {
      const [left = "", right = ""] = a.split("*");
      symbols.add(a);
      for (const b of Object.keys(next.symbols ?? {})) {
        const [l = "", r = ""] = b.split("*");
        if (!(l.startsWith(left) || left.startsWith(l)) || !(r.endsWith(right) || right.endsWith(r))) continue;
        symbols.add((l.length > left.length ? l : left) + "*" + (r.length > right.length ? r : right));
      }
    }
  }
  return [...symbols].every(symbol => unchanged(old, next, key, { symbol }, lookup));
}

export function compatible(published: Manifest[], current: Manifest | undefined, manifest: Manifest, slots: { feed: Feed }[], lookup: Lookup = () => undefined) {
  // 已落盘的值不带单位，关掉最后一块图后也不能重新解释它。
  for (const version of published) {
    if (!version.goes || !manifest.goes) continue;
    for (const key of Object.keys(manifest.gives)) {
      if (!Object.hasOwn(version.gives, key)) continue;
      if (!history(version, manifest, key, lookup)) throw Error(`${key} 请保留历史种类和单位，或改用新产出名`);
    }
  }
  const inputs = Object.entries(current?.needs ?? {});
  for (const { feed } of slots) {
    if (feed.module !== manifest.name) continue;
    const out = manifest.gives[feed.output];
    const old = current?.gives[feed.output];
    if (!Object.hasOwn(manifest.gives, feed.output) || !out || (old && old.kind !== out.kind)) {
      throw Error(`${feed.output} 仍在使用，请保留原产出和种类，或先取消订阅`);
    }
    if (old && current && !unchanged(current, manifest, feed.output, feed.params, lookup, feed.from))
      throw Error(`${feed.output} 仍在使用，请保留原单位或改用新产出名`);
    if (inputs.length !== Object.keys(manifest.needs ?? {}).length ||
        inputs.some(([key, need]) => manifest.needs?.[key]?.kind !== need.kind)) {
      throw Error(`${feed.output} 仍在使用，请保留 needs 的输入名和种类，或先取消订阅`);
    }
    const params = cleanParams(out.params, feed.params);
    if (Object.keys(params).length !== Object.keys(feed.params).length)
      throw Error(`${feed.output} 仍在使用，新增参数会改变订阅，请保留原参数或改用新产出名`);
  }
}
