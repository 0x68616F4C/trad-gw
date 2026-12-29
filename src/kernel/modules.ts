import type { Manifest } from "../base/index";
import { kind, spanOf } from "../kinds/index";
import type { Net } from "../net/index";
import type { Store } from "../store/index";
import { type Check, check, match, type Report } from "./check";
import { openHub } from "./hub";
import { type Approver, compatible, proposals, validate } from "./permit";
import { openSource, type Source } from "./source";

export type { Approver, Report };
export type Modules = ReturnType<typeof openModules>;
type Options = { store: Store; net: Net; approve: Approver; now(): number };
type Submission = { name: string; manifest: unknown; code: string };
type Draft = Submission & Report & { author: string };
const waiting: Check = { what: "进度", ok: null, say: "还在查，用 draft 看结果" };

export function openModules({ store, net, approve, now }: Options) {
  const names = new Set<string>();
  const stopped = new Set<string>();
  const running = new Map<string, Source>();
  const crashes = new Map<string, number[]>();
  const errors = new Map<string, string[]>();
  const pending = new Map<string, Draft>();
  const tasks = new Set<Promise<unknown>>();
  const closing = new AbortController();
  const sources = new Map<Source, number>();
  const manual = new Set<string>();
  // 网络层重试、重连也会调用 has，收回许可后旧连接不能再凭快照重连。
  function allowed(name: string) {
    return new class extends Set<string> {
      override has(host: string) {
        return store.permits(name).some((p) => p.host === host);
      }
    }();
  }
  const versions = (name: string) => store.versions(name);
  for (const state of store.moduleStates()) {
    names.add(state.name);
    if (state.stopped) stopped.add(state.name);
    errors.set(state.name, state.errors);
  }

  function event(who: string, name: string, op: string, data?: object) {
    const kind = op === "错误" || op === "核对" ? "machine" : "action";
    store.event(who, "模块 " + JSON.stringify({ name, op, ...data }), kind);
  }
  function error(name: string, why: string) {
    if (closing.signal.aborted) return;
    const recent = [why, ...errors.get(name) ?? []].slice(0, 5);
    store.setErrors(name, recent);
    errors.set(name, recent);
    event("kernel", name, "错误", { say: why });
  }
  function track<T>(p: Promise<T>) {
    tasks.add(p);
    const remove = () => tasks.delete(p);
    p.then(remove, remove);
    return p;
  }
  function retire(src: Source) {
    if (sources.delete(src)) track(src.close());
  }
  function source(name: string): Source | null {
    if (stopped.has(name) || closing.signal.aborted) return null;
    const current = running.get(name);
    if (current) return current;
    const n = store.active(name);
    if (!n) return null;
    const row = versions(name).find((v) => v.ver === n)!;
    const version = { module: name, n, manifest: row.manifest, code: row.code };
    const src = openSource({ version, net, allowed: allowed(name), now });
    sources.set(src, 0);
    running.set(name, src);
    const follow = src.follow;
    const checks = Array.isArray(row.checks) ? row.checks as Check[] : [];
    const needed = new Set(
      checks.filter((c) => c.ok === null && c.what.endsWith(" 前后对不对得上")).map((c) => c.what),
    );
    function record(what: string, ok: boolean, say: string) {
      if (closing.signal.aborted || running.get(name) !== src) return;
      const result = { what, ok, say };
      const index = checks.findIndex((check) => check.what === what);
      checks[index] = result;
      store.setChecks(name, version.n, checks);
      event("kernel", name, "核对", { n, ...result });
      if (!ok) error(name, say);
    }
    src.follow = (feed, on) => {
      let invalid = 0;
      const sub = follow(feed, {
        ...on,
        bad(why) {
          if (++invalid === 10) error(name, feed.output + " 连续丢弃 10 条异常行情，请让 AI 检查模块：" + why);
          on.bad(why);
        },
        items(items) {
          invalid = 0;
          on.items(items);
          if (!needed.size) return;
          const what = feed.output + " 前后对不对得上";
          if (!needed.has(what)) return;
          const final = items.find((x) => x.final !== false);
          if (!final) return;
          const width = spanOf(kind(version.manifest.gives[feed.output]!.kind)!, feed.params);
          if (!width) return;
          needed.delete(what);
          track(
            match(src, feed, final, width, now()).then(
              (matched) => {
                if (matched) record(what, true, "首次收盘核对通过");
                else needed.add(what);
              },
              (e) => record(what, false, String(e)),
            ),
          );
        },
      });
      sources.set(src, sources.get(src)! + 1);
      let ended = false;
      return {
        stop(immediate = false) {
          if (ended) return;
          ended = true;
          sub.stop(immediate);
          const count = sources.get(src);
          if (count === undefined) return;
          sources.set(src, count - 1);
          if (count === 1 && running.get(name) !== src) retire(src);
        },
      };
    };
    src.gone.then((why) => {
      if (running.get(name) !== src || closing.signal.aborted) return;
      running.delete(name);
      retire(src);
      const t = now();
      const recent = (crashes.get(name) ?? []).filter((x) => x > t - 300000);
      recent.push(t);
      crashes.set(name, recent);
      error(name, why);
      if (recent.length >= 3) {
        error(name, "5 分钟内崩溃 3 次，已自动停用，请修复模块再启用");
        stop("kernel", name);
      } else hub.changed(name);
    });
    return src;
  }
  const hub = openHub({ store, now, source, error });
  function change(who: string, name: string, on: boolean) {
    if (!store.active(name)) throw Error(`请先提交并通过 ${name} 的检查`);
    if (pending.has(name)) manual.add(name);
    store.setStopped(name, !on);
    if (on) stopped.delete(name);
    else stopped.add(name);
    event(who, name, on ? "启用" : "停用");
    crashes.delete(name);
    running.delete(name);
    hub.changed(name);
    for (const [src, count] of sources) {
      if (src.version.module !== name || running.get(name) === src) continue;
      if (!on || !count) retire(src);
    }
  }
  function ready(name: string, manifest: unknown) {
    validate(name, manifest, allowed(name));
    const active = store.active(name);
    const current = running.get(name)?.version.manifest ??
      (active ? store.manifest(name, active) : undefined);
    compatible(store.published(name), current, manifest, hub.list(), key => source(key)?.version.manifest);
  }
  const propose = proposals(store, approve, closing.signal);
  async function start(who: string, name: string) {
    const n = store.active(name);
    const manifest = n && store.manifest(name, n);
    if (!manifest) throw Error("请先提交并通过模块检查");
    if (manifest.goes && stopped.has(name)) {
      const { http, socket } = manifest.goes;
      const hosts = new Set([...http.map(rule => rule.split("/")[0]!), ...socket]);
      for (const { host } of store.permits(name)) hosts.delete(host);
      const missing = [...hosts];
      // 原先分批批准的模块可能超过系统窗口一次能列出的五个网站。
      while (missing.length) {
        const { ok, say } = await propose(who, {
          name, title: manifest.title, hosts: missing.splice(0, 5), why: "重新启用行情模块",
        }, "未批准网站许可");
        if (!ok) throw Error(say + "，模块保持停用");
        if (store.active(name) !== n) throw Error("模块版本已更换，请刷新后重试");
      }
    }
    ready(name, manifest);
    if (stopped.has(name)) change(who, name, true);
  }
  function stop(who: string, name: string) {
    change(who, name, false);
  }
  function revoke(who:string,name:string,host:string) {
    if(!allowed(name).has(host))throw Error("许可已收回，请刷新设置");
    store.revoke(name,host);
    net.revoke?.(name,host);
    event(who,name,"收回许可",{host});
    if(store.active(name)&&!stopped.has(name))stop(who,name);
  }
  function rollback(who: string, name: string, n: number) {
    const all = versions(name);
    const target = all.find((v) => v.ver === n);
    if (!target || target.hidden || !passed(target.checks)) throw Error("请选择通过检查且未收起的版本");
    ready(name, target.manifest);
    for (const v of all) {
      if (v.ver > n) store.hide(name, v.ver);
    }
    store.activate(name, n);
    event(who, name, "退回 " + n);
    change(who, name, true);
  }
  function passed(checks: unknown): checks is Check[] {
    return Array.isArray(checks) && checks.length > 0 && checks.every((c) => c && (c.ok === true || c.ok === null));
  }
  async function submit(who: string, request: Submission): Promise<Report> {
    if (closing.signal.aborted) throw Error("模块管理已关闭，请重新打开");
    const { name, code, manifest } = structuredClone(request);
    if (typeof name !== "string" || typeof code !== "string") throw Error("请用文字填写 name 和 code");
    if (pending.has(name)) throw Error("同名模块还在查，请先用 draft 查看结果");
    const n = versions(name).length + 1;
    const report: Report = { n, ok: false, live: false, checks: [] };
    pending.set(name, { name, code, manifest, author: who, ...report });
    const work = track((async () => {
      try {
        await check({ name, manifest, code, allowed: allowed(name), now, net, signal: closing.signal }, report);
        if (report.ok) {
          try {
            ready(name, manifest);
          } catch (e) {
            report.ok = false;
            report.checks.push({ what: "上线", ok: false, say: String(e) });
          }
        }
        if (report.ok && stopped.has(name)) {
          report.checks.push({ what: "上线", ok: null, say: "模块已停用，请用户在开始页选择版本并启用" });
        } else if (report.ok && manual.has(name)) {
          report.checks.push({ what: "上线", ok: null, say: "检查期间已切换或停用，保留手动选择" });
        }
        // 清单本身不合法的草稿也要留住，不能交给 source。
        const saved = { ...(typeof manifest === "object" && manifest ? manifest : {}), name } as Manifest;
        store.saveVersion({ manifest: saved, code, author: who, checks: report.checks });
        names.add(name);
        event(who, name, "提交 " + n);
        if (report.ok && !stopped.has(name) && !manual.has(name) && !closing.signal.aborted) {
          store.activate(name, n);
          change(who, name, true);
          report.live = true;
        }
        return report;
      } finally {
        pending.delete(name);
        manual.delete(name);
      }
    })());
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<Report>((resolve) => {
          timeout = setTimeout(() => resolve({ ...report, checks: [...report.checks, waiting] }), 40000);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
  function draft(name: string) {
    const recent = errors.get(name) ?? [];
    const job = pending.get(name);
    if (job) return structuredClone({ ...job, checks: [...job.checks, waiting], errors: recent });
    const row = versions(name).at(-1);
    if (!row) return null;
    const checks = Array.isArray(row.checks) ? row.checks as Check[] : [];
    return {
      ...row,
      name,
      n: row.ver,
      ok: passed(checks),
      live: !stopped.has(name) && store.active(name) === row.ver,
      checks,
      errors: [...new Set([...checks.filter((x) => x.ok === false).map((x) => x.say), ...recent])].slice(0, 5),
    };
  }
  function list() {
    return [...names].map((name) => {
      const n = store.active(name);
      const manifest = running.get(name)?.version.manifest ?? (n ? store.manifest(name, n) : undefined);
      const live = !!n && !stopped.has(name);
      return {
        name,
        n,
        manifest: structuredClone(manifest),
        live,
        versions: store.recentVersions(name).map(v => ({
          n: v.n, at: v.at, ok: !v.hidden && passed(v.checks), live: live && n === v.n, ...v.hidden && { hidden: true as const },
        })),
        errors: [...errors.get(name) ?? []],
      };
    });
  }
  async function close() {
    closing.abort();
    hub.close();
    running.clear();
    for (const s of sources.keys()) retire(s);
    await Promise.allSettled(tasks);
  }
  return { propose, submit, draft, list, revoke, rollback, stop, start, source, hub, close };
}
