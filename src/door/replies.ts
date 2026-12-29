import { feedOf } from "../base";
import { bool, id, number, opening, row, word, type Ask, type Push, type Row } from "./protocol";

function check(ok: boolean) {
  if (!ok) throw Error("内核返回的数据不完整，请检查内核版本后重连");
}

function list(x: unknown): unknown[] {
  if (!Array.isArray(x)) throw Error("内核应返回数组，请检查版本");
  return x;
}

function texts(x: unknown) {
  check(list(x).every(s => typeof s === "string"));
}

function span(x: unknown) {
  check(Array.isArray(x) && x.length === 2 && x.every(Number.isSafeInteger) && x[0] < x[1]);
}

function feed(x: unknown) {
  feedOf(JSON.stringify(x));
}

function state(x: unknown) {
  const s = row(x);
  check(["off","live","filling","down","error"].includes(word(s.is,"is")));
  if (s.last !== null) number(s.last,"last");
  if (s.why !== undefined) check(typeof s.why === "string");
  if (s.since !== undefined && s.since !== null) number(s.since,"since");
  if (s.covers !== undefined) list(s.covers).forEach(span);
  if (s.retryAt !== undefined) number(s.retryAt,"retryAt");
}

function items(x: Row) {
  for (const value of list(x.items)) {
    const item = row(value);
    number(item.at,"at");
    number(item.known,"known");
    row(item.v);
    if (item.id !== undefined) check(typeof item.id === "string");
    if (item.final !== undefined) bool(item.final,"final");
  }
}

function menu(x: unknown) {
  const m = row(x);
  word(m.title,"title");
  if (m.block === "chart") {
    const panes = list(m.panes);
    check(panes.length > 0);
    for (const p of panes) {
      const layers = list(row(p).layers);
      check(layers.length > 0);
      for (const l of layers) {
        word(row(l).as,"as");
        feed(row(l).feed);
      }
    }
  } else {
    check(m.block === "book" || m.block === "table");
    feed(m.feed);
  }
}

export function push(x: Row): Push {
  switch (x.do) {
    case "colors": bool(x.red,"red"); break;
    case "seen": bool(x.here,"here"); bool(x.visible,"visible"); break;
    case "menu": menu(x.menu); bool(x.changed,"changed"); break;
    case "state": id(x.sub); state(x.state); break;
    case "past": case "now":
      id(x.sub);
      items(x);
      if (x.do === "past") list(x.covers).forEach(span);
      break;
    case "marks":
      feed(x.feed);
      for (const mark of list(x.items)) {
        const m = row(mark);
        number(m.at,"at");
        word(m.session,"session");
        check(typeof m.text === "string");
      }
      break;
    case "open":
      id(x.id);
      opening(x);
      if (x.block !== undefined) word(x.block,"block");
      break;
    case "front": case "close":
      id(x.id);
      word(x.where,"where");
      word(x.block,"block");
      break;
    default: throw Error("不认识这种推送，请检查内核版本");
  }
  return x as Push;
}

function found(x: Row) {
  for (const value of list(x.modules)) {
    const m = row(value);
    word(m.name,"name");
    bool(m.live,"live");
    texts(m.errors);
    if (m.n !== null) number(m.n,"n");
    const versions = list(m.versions);
    check(versions.length <= 20);
    for (const item of versions) {
      const v = row(item);
      check(number(v.n,"n") > 0);
      number(v.at,"at");
      bool(v.ok,"ok");
      bool(v.live,"live");
      if (v.hidden !== undefined) bool(v.hidden,"hidden");
    }
    if (m.manifest !== undefined) {
      const spec = row(m.manifest);
      word(spec.name,"name");
      for (const output of Object.values(row(spec.gives))) {
        word(row(output).kind,"kind");
        row(row(output).params);
      }
    }
  }
  for (const value of list(x.sessions)) {
    const s = row(value);
    word(s.session,"session");
    check(number(s.marks,"marks") > 0);
  }
  for (const value of list(x.feeds)) {
    const f = row(value);
    state(f.state);
    feed(f.feed);
    texts(f.who);
    bool(f.always,"always");
    check(typeof f.key === "string");
  }
  for (const value of list(x.blocks)) {
    const b = row(value);
    word(b.block,"block");
    bool(b.here,"here");
    word(b.owner,"owner");
    number(b.version,"version");
    if (b.where !== undefined) word(b.where,"where");
    if (b.beside !== undefined) word(b.beside,"beside");
    menu(b.menu);
  }
  if (x.pick !== null) {
    const p = row(x.pick);
    word(p.id,"id");
    feed(p.feed);
    span(p.span);
  }
}

export function reply(op: Ask["do"], value: unknown) {
  switch (op) {
    case "settings":
      list(row(value).kept).forEach(f=>feed(f));
      for(const p of list(row(value).permits)){word(row(p).name,"name");word(row(p).host,"host")}
      break;
    case "find": found(row(value)); break;
    case "query": {
      const r = row(value);
      items(r);
      list(r.covers).forEach(span);
      state(r.state);
      if (r.asOf !== null) number(r.asOf,"asOf");
      break;
    }
    case "show":
      word(row(value).block,"block");
      check(typeof row(value).where === "string");
      bool(row(value).here, "here");
      break;
    case "open": word(value,"where"); break;
    case "setting": check(value === null || typeof value === "string"); break;
    case "propose":
      bool(row(value).ok,"ok");
      check(typeof row(value).say === "string");
      break;
    case "write": case "draft": {
      if (op === "draft" && value === null) break;
      const r = row(value);
      if (op === "draft") {
        word(r.name,"name");
        texts(r.errors);
        check(typeof r.code === "string");
      }
      number(r.n,"n");
      bool(r.ok,"ok");
      bool(r.live,"live");
      for (const c of list(r.checks)) {
        const {what,say,ok} = row(c);
        check(typeof what === "string" && typeof say === "string" && (ok === null || typeof ok === "boolean"));
      }
      break;
    }
    default: check(value === true);
  }
}
