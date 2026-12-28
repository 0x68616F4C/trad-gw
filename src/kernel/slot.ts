import { feedKey, type Feed, type Item, type Output, type Span } from "../base/index";
import { identity, kind } from "../kinds/index";
import type { Store } from "../store/index";
import type { Source } from "./source";
import { align, order, pageEnd } from "./history";

export type State = {
  is: "off" | "filling" | "live" | "down" | "error";
  last: number | null;
  why?: string;
  retryAt?: number;
  since?: number | null;
  covers?: Span[];
};

export type Answer = { items: Item[]; covers: Span[]; state: State; asOf: number | null; next: number | null };

export function page(result: Answer): Answer {
  const next = pageEnd(result.items);
  if (next === null) return result;
  const items = result.items.filter((x) => x.at < next);
  const covers = result.covers.filter(([a]) => a < next).map(([a,b]): Span => [a, Math.min(b,next)]);
  return { ...result, items, covers, next, asOf: items.at(-1)?.at ?? null };
}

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
  error(name: string, why: string): void;
  bad(key: string, why: string): void;
};

export abstract class Slot {
  readonly key: string;
  readonly feed: Feed;
  readonly type;
  readonly width: number;
  readonly clients = new Set<Client>();
  readonly parents = new Map<Slot, number>();
  readonly readers = new Set<{ who: string }>();
  readonly waiting = new Set<() => void>();
  private queries = new Map<string, Promise<Answer>>();
  src: Source;
  idle = Infinity;
  private keptFrom = Infinity;
  get always() {
    return this.keptFrom !== Infinity;
  }
  set always(on: boolean) {
    if (on !== this.always) this.keptFrom = on ? this.edge() : Infinity;
  }
  state: State = { is: "off", last: null };
  generation = 0;
  from = Infinity;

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
  abstract start(): void;
  abstract lookup(span: Span, plan: Plan): Promise<Answer>;
  abstract change(src: Source): void;
  abstract disconnect(): void;

  get active() {
    return this.ctx.slots.get(this.key) === this;
  }
  get wanted() {
    return this.always || this.parents.size > 0 || this.clients.size > 0 || this.readers.size > 0;
  }
  edge() {
    return align(this.feed, this.ctx.now(), this.width);
  }

  schedule(_at?: number) {}
  cache(_c: Client) {}
  async materialize(span: Span) {
    return this.read(span);
  }

  invalidate() {
    this.queries.clear();
  }

  async query(who: string, span: Span, plan: Plan) {
    const reader = { who };
    this.readers.add(reader);
    this.idle = Infinity;
    const key = span.join();
    try {
      let work = this.queries.get(key);
      if (!work) {
        work = this.lookup(span, plan).then(result => {
          if (this.queries.get(key) !== work) throw Error("数据源已切换，请重新查询");
          return result;
        }).finally(() => {
          if (this.queries.get(key) === work) this.queries.delete(key);
        });
        this.queries.set(key, work);
      }
      return await work;
    } finally {
      this.readers.delete(reader);
      if (!this.wanted) this.release();
    }
  }

  answer(items: Item[], covers: Span[], state = this.state, next: number | null = null): Answer {
    const asOf = items.at(-1)?.at ?? null;
    if (state.is === "off") state = { is: "live", last: asOf };
    if (state.last === null && asOf !== null) state = { ...state, last: asOf };
    if (!items.length && state.is === "live") state = { ...state, why: "所查时段暂无数据" };
    const result = { items, covers, state, asOf, next };
    // 有周期的内部输入可能多带预热条数，不能在这里截断。
    return this.width ? result : page(result);
  }

  notify(c: Client) { c.on.state(this.state); }

  update(is: State["is"], why?: string, retryAt?: number) {
    this.state = { is, last: this.state.last, why, retryAt };
    for (const check of this.waiting) check();
    for (const c of this.clients) this.notify(c);
    for (const parent of this.parents.keys()) parent.schedule();
  }

  last(items: Item[]) {
    let last = this.state.last;
    for (const x of items) last = Math.max(last ?? -Infinity, x.at);
    this.state = { ...this.state, last };
  }

  deliver() {
    const batches = new Map<string, [Item[], Span[]]>();
    for (const c of this.clients) {
      if (c.from >= c.until) continue;
      const range: Span = [c.from, c.until];
      const key = range.join();
      let batch = batches.get(key);
      if (!batch) {
        batch = [this.read(range), this.covers(range)];
        batches.set(key, batch);
      }
      c.until = c.from;
      if (c.pending.size) for (const x of batch[0]) c.pending.delete(identity(this.type, x));
      c.on.past(...batch);
    }
  }

  publish(items: Item[]) {
    this.last(items);
    for (const check of this.waiting) check();
    for (const c of this.clients) {
      if (c.until === Infinity) continue;
      for (const x of items) {
        if (x.at >= c.from) c.pending.set(identity(this.type, x), x);
      }
      if (c.pending.size) this.ctx.flush(c.sent + 100);
    }
    if (items.length) {
      const earliest = items.reduce((a, x) => Math.min(a, x.at), Infinity);
      for (const parent of this.parents.keys()) parent.schedule(earliest);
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

  private earliest() {
    let from = this.keptFrom;
    for (const c of this.clients) from = Math.min(from, c.from);
    for (const start of this.parents.values()) from = Math.min(from, start);
    return from;
  }

  need() {
    this.idle = Infinity;
    const prev = this.from;
    this.from = this.earliest();
    if (this.from < prev || this.state.is === "off") this.start();
    else {
      if (this.from > prev) this.shrink();
      if (this.state.is === "live" || this.state.is === "error") this.deliver();
    }
  }

  attach(who: string, from: number, on: On) {
    const c: Client = {
      who,
      from,
      on,
      pending: new Map(),
      until: Infinity,
      sent: -Infinity
    };
    if (this.state.is !== "live") this.cache(c);
    this.clients.add(c);
    this.need();
    this.notify(c);
    return {
      more: (start: number) => {
        if (!this.clients.has(c) || !Number.isSafeInteger(start) || start >= c.from) return;
        c.from = start;
        this.need();
      },
      drop: () => {
        if (this.clients.delete(c)) this.release();
      }
    };
  }

  shrink() {}

  release() {
    const prev = this.from;
    this.from = this.earliest();
    if (this.from > prev) this.shrink();
    if (this.wanted) return;
    if (this.state.is === "off") return this.stop();
    this.idle = this.ctx.now() + 30000;
    this.ctx.wake(this.idle);
  }

  reset() {
    this.state = { is: "off", last: null };
    for (const c of this.clients) {
      c.pending.clear();
      c.until = Infinity;
    }
  }

  stop() {
    this.invalidate();
    this.generation++;
    this.disconnect();
    this.reset();
    this.update("off");
    if (!this.wanted) this.ctx.slots.delete(this.key);
  }

  tick() {
    if (this.idle <= this.ctx.now()) this.stop();
    else this.ctx.wake(this.idle);
  }
}
