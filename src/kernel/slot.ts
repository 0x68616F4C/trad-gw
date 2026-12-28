import { feedKey, type Feed, type Item, type Output, type Span } from "../base/index";
import { identity, kind } from "../kinds/index";
import type { Store } from "../store/index";
import type { Source } from "./source";
import { align, order } from "./history";

export type State = {
  is: "off" | "filling" | "live" | "down" | "error";
  last: number | null;
  why?: string;
  retryAt?: number;
};

export type On = {
  past(items: Item[], covers: Span[]): void;
  now(items: Item[]): void;
  state(s: State): void;
};

export type Client = {
  who: string;
  on: On;
  from: number;
  until: number;
  query: boolean;
  pending: Map<string, Item>;
  sent: number;
};

export type Plan = {
  feed: Feed;
  src: Source;
  out: Output;
  inputs: Record<string, Plan>;
  width: number;
};

export type Context = {
  store: Store;
  now(): number;
  slots: Map<string, Slot>;
  get(plan: Plan): Slot;
  wake(at: number): void;
  flush(at: number): void;
  bad(key: string, why: string, notify?: (why: string) => void): void;
};

export abstract class Slot {
  readonly key: string;
  readonly feed: Feed;
  readonly type;
  readonly width: number;
  readonly clients = new Set<Client>();
  readonly parents = new Set<Slot>();
  readonly queries = new Map<string, Promise<Item[]>>();
  src: Source;
  idle = Infinity;
  always = false;
  state: State = { is: "off", last: null };
  generation = 0;
  from = Infinity;
  to = -Infinity;

  constructor(
    readonly ctx: Context,
    readonly p: Plan
  ) {
    this.feed = p.feed;
    this.key = feedKey(p.feed);
    this.type = kind(p.out.kind)!;
    this.width = p.width;
    this.src = p.src;
  }

  abstract read(span: Span): Item[];
  abstract covers(span: Span): Span[];
  abstract start(fresh: boolean): void;
  abstract change(src: Source): void;
  abstract disconnect(): void;

  get active() {
    return this.ctx.slots.get(this.key) === this;
  }
  get wanted() {
    return this.always || this.parents.size > 0 || this.clients.size > 0;
  }
  get historical() {
    return this.to <= this.edge();
  }
  edge() {
    return align(this.feed, this.ctx.now(), this.width);
  }

  schedule(_at?: number) {}
  cache(_c: Client) {}
  async materialize(span: Span) {
    return this.read(span);
  }

  update(is: State["is"], why?: string, retryAt?: number) {
    this.state = { is, last: this.state.last, why, retryAt };
    for (const c of this.clients) c.on.state(this.state);
    for (const parent of this.parents) parent.schedule();
  }

  last(items: Item[]) {
    let last = this.state.last;
    for (const x of items) last = Math.max(last ?? -Infinity, x.at);
    this.state = { ...this.state, last };
  }

  deliver() {
    for (const c of this.clients) {
      if (c.query || c.from >= c.until) continue;
      const range: Span = [c.from, c.until];
      const rows = this.read(range);
      c.until = c.from;
      for (const x of rows) c.pending.delete(identity(this.type, x));
      c.on.past(rows, this.covers(range));
    }
  }

  publish(items: Item[]) {
    this.last(items);
    for (const c of this.clients) {
      if (c.query) {
        c.on.state(this.state);
        continue;
      }
      if (c.until === Infinity) continue;
      for (const x of items) {
        if (x.at >= c.from) c.pending.set(identity(this.type, x), x);
      }
      if (c.pending.size) this.ctx.flush(c.sent + 100);
    }
    if (items.length) {
      const earliest = items.reduce((a, x) => Math.min(a, x.at), Infinity);
      for (const parent of this.parents) parent.schedule(earliest);
    }
  }

  send() {
    for (const c of this.clients) {
      if (!c.pending.size) continue;
      if (Date.now() < c.sent + 100) {
        this.ctx.flush(c.sent + 100);
        continue;
      }
      c.sent = Date.now();
      const xs = [...c.pending.values()].sort(order);
      c.pending.clear();
      c.on.now(xs);
    }
  }

  need(from: number, to = Infinity) {
    this.idle = Infinity;
    if (from >= this.from && to <= this.to && this.state.is !== "off") {
      if (this.state.is === "live" || this.state.is === "error") this.deliver();
      return;
    }
    this.from = Math.min(this.from, from);
    this.to = Math.max(this.to, to);
    this.start(this.state.is === "off" && Number.isFinite(to) && !this.historical);
  }

  attach(who: string, from: number, on: On, to?: number) {
    const c: Client = {
      query: to !== undefined,
      who,
      from,
      on,
      pending: new Map(),
      until: Infinity,
      sent: -Infinity
    };
    if (!c.query && this.state.is !== "live") this.cache(c);
    this.clients.add(c);
    this.need(from, to);
    on.state(this.state);
    return {
      more: (start: number) => {
        if (!this.clients.has(c) || !Number.isSafeInteger(start) || start >= c.from) return;
        c.from = start;
        this.need(start);
      },
      drop: () => {
        if (this.clients.delete(c)) this.release();
      }
    };
  }

  release() {
    if (this.wanted) return;
    if (this.historical) return this.stop();
    this.idle = this.ctx.now() + 30000;
    this.ctx.wake(this.idle);
  }

  stop() {
    this.generation++;
    this.disconnect();
    this.update("off");
    if (!this.wanted) this.ctx.slots.delete(this.key);
  }

  tick() {
    if (this.idle <= this.ctx.now()) this.stop();
    else this.ctx.wake(this.idle);
  }
}
