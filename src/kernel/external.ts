import type { Item, Span } from "../base/index";
import { chunks, closedSpan, confirmPast, fillEvents, mergeItems, pageEnd, pageSize, recent, retryable, runs } from "./history";
import { grouped } from "./issues";
import { Slot, type Client } from "./slot";
import type { Source } from "./source";

export class External extends Slot {
  private follow?: ReturnType<Source["follow"]>;
  private candidate?: { src: Source; watch: ReturnType<Source["follow"]>; due: number };
  private current?: Item;
  private saved = -Infinity;
  private buffer = new Map<string, Item>();
  private filling = false;
  private again = false;
  private retry = Infinity;
  private recentFrom?: number;
  private delay = 5000;

  async lookup(span: Span) {
    const cached = this.width ? [] : this.read(span, pageSize + 1);
    let next = pageEnd(cached);
    if (next !== null) span = [span[0], next];
    const edge = this.edge();
    const current = !!this.src.version.manifest.gives[this.feed.output]?.live && span[0] <= edge && edge < span[1];
    const fresh = current && !this.follow;
    if (fresh) this.start(false, span[0]);
    const done = Promise.withResolvers<void>();
    let timer = setTimeout(() => done.reject(Error("查询超时，请检查模块和连接")), 30000);
    let started = false, loaded = false, ended = false;
    const check = () => {
      const { is, last, why } = this.state;
      if (current && (is === "off" || is === "error")) return done.reject(Error(why ?? "模块已停止，请重新启用"));
      if (!started) {
        if (current && is === "filling" && !this.filling) return;
        started = true;
        // 接通时图可能还在补历史，不能等图放行后才开始计时。
        if (current && is !== "down") {
          clearTimeout(timer);
          timer = setTimeout(done.resolve, 2000);
        }
        this.fillSpan(span, fresh, { cached, ended: () => ended }).then((cut) => {
          if (typeof cut === "number") next = cut;
          loaded = true;
          check();
        }, done.reject);
      }
      const ready = this.past === "recent" ? is !== "filling" : last !== null && (!this.width || last >= edge);
      if (loaded && (!current || is === "down" || ready)) done.resolve();
    };
    if (current) this.waiting.add(check);
    try {
      check();
      await done.promise;
      const range: Span = [span[0], next ?? span[1]];
      return this.answer(this.read(range, this.width ? undefined : pageSize + 1), this.covers(range), this.state, next);
    } finally {
      ended = true;
      clearTimeout(timer);
      this.waiting.delete(check);
    }
  }

  private get past() {
    return this.type.keep !== "now" && (this.src.version.manifest.gives[this.feed.output]?.past ?? true);
  }

  read(span: Span, first?: number) {
    const last = typeof this.type.keep === "number" && !this.always ? this.type.keep : undefined;
    const rows = this.ctx.store.read(this.feed, span, first ? { first } : { last });
    const x = this.current;
    if (x && x.at >= span[0] && x.at < span[1]) {
      const end = rows.at(-1);
      if (!end || end.at < x.at) rows.push(x);
      else if (end.at === x.at && this.type.keep === "now") rows[rows.length - 1] = x;
    }
    return rows;
  }

  covers([a, b]: Span): Span[] {
    return this.ctx.store.covers(this.feed, [a, b]).map(([x, y]) => [Math.max(x, a), Math.min(y, b)]);
  }

  override cache(c: Client) {
    const range: Span = [c.from, Infinity];
    const cached = this.read(range);
    if (!cached.length) return;
    this.last(cached);
    c.until = c.from;
    c.on.past(cached, this.covers(range));
  }

  private save(items: Item[], history?: Span, quiet = false) {
    const { store } = this.ctx;
    const by = this.src.version.n;
    const every = this.type.keepEvery ?? 0;
    const finals = items.filter((x) => {
      if (x.final === false) return false;
      if (!every || !this.always) return true;
      if (x.at - this.saved < every) return false;
      this.saved = x.at;
      return true;
    });
    if (this.type.keep !== "now" || this.always) {
      if (finals.length && !store.add(this.feed, by, finals) && !history && items.length === 1) return;
      if (history && (!this.width || this.past === "recent")) store.cover(this.feed, by, history);
      else for (const span of runs(finals, this.width)) store.cover(this.feed, by, span);
    }
    if (quiet) return;
    let last = this.state.last ?? -Infinity;
    items = items.filter(x => {
      if (x.final === false && (x.at < last || (x.at === last &&
          (!this.current || this.current.at !== x.at || this.current.known > x.known)))) return false;
      if (x.at >= last) {
        last = x.at;
        this.current = x.final === false || this.type.keep === "now" ? x : undefined;
      }
      return true;
    });
    this.publish(items);
  }

  private receive(items: Item[]) {
    if (this.state.is === "filling") return mergeItems(this.type, this.buffer, items);
    const prev = this.state.last;
    this.save(items);
    if (this.state.is !== "live" || !this.width || prev === null || this.past !== true) return;
    if (items.some((x) => x.at > prev && this.ctx.store.gaps(this.feed, [prev, x.at]).length)) {
      this.update("down", "实时缺了一段，正在补取", this.ctx.now());
      void this.fill();
    }
  }

  private async fillSpan(range: Span, fresh: boolean, query?: { cached: Item[]; ended(): boolean }) {
    const gen = this.generation;
    const src = this.src;
    if (!Number.isFinite(range[0]) || (query && this.past === "recent")) return;
    const { store, now, bad } = this.ctx;
    if (this.past === "recent") {
      const to = now();
      // 退避期间实时仍会推进 last，补取必须沿用接通时的起点。
      const last = this.recentFrom ?? this.state.last ?? store.read(this.feed, [range[0], to], { last: 1 })[0]?.at;
      this.recentFrom ??= Math.max(range[0], last ?? range[0]);
      if (this.recentFrom >= to) return;
      const result = await recent(src, this.feed, [this.recentFrom, to]);
      if (gen !== this.generation) return;
      for (const why of result.bad) bad(this.key, why);
      this.save(result.items, result.cover);
      return;
    }
    const [from, to] = closedSpan(this.feed, range, this.width, now());
    if (!this.past || from >= to) return;
    const gaps = store.gaps(this.feed, [from, to]);
    if (fresh && !gaps.some((s) => s[1] === to)) gaps.push([Math.max(from, to - (this.width || 1000)), to]);
    const save = (items: Item[], span: Span, errors: string[]) => {
      if (!this.active || src !== this.src) throw Error("数据源已切换，请重新查询");
      for (const why of errors) bad(this.key, why);
      this.save(items, errors.length ? undefined : span, !!query);
    };
    if (query && !this.width) return fillEvents(src, this.feed, gaps, query.cached, save, query.ended);
    for (const span of chunks(gaps, this.width, () => query ? -Infinity : this.from)) {
      const result = await confirmPast(src, this.feed, span, now());
      if (query ? query.ended() : gen !== this.generation) return;
      save(result.items, span, result.bad);
      for (const empty of result.empty) store.cover(this.feed, src.version.n, empty);
    }
  }

  private async fill(fresh = false, queryFrom = Infinity) {
    if (this.filling) {
      this.again = true;
      return;
    }
    const gen = this.generation;
    this.filling = true;
    this.retry = Infinity;
    // 首次接入才需要扣住实时。后台重试时继续交付行情。
    if (this.state.is !== "error") this.update("filling");
    let failure: string | undefined;
    try {
      do {
        this.again = false;
        const from = this.past === "recent" ? Math.min(this.from, queryFrom) : this.from;
        await this.fillSpan([this.recentFrom ?? from, Infinity], fresh);
        if (gen !== this.generation) return;
        fresh = false;
      } while (this.again);
      this.delay = 5000;
    } catch (error) {
      if (gen !== this.generation) return;
      failure = String(error);
      if (retryable(error)) {
        this.retry = this.ctx.now() + this.delay;
        this.delay = Math.min(this.delay * 2, 60000);
        this.ctx.wake(this.retry);
      }
    }
    this.filling = false;
    this.drain();
    this.deliver();
    if (failure) this.update("error", failure, Number.isFinite(this.retry) ? this.retry : undefined);
    else this.update("live");
    this.ctx.flush(Date.now());
  }

  private drain() {
    if (!this.buffer.size) return;
    this.save([...this.buffer.values()]);
    this.buffer.clear();
  }

  private cancel() {
    this.generation++;
    this.filling = false;
    this.retry = Infinity;
    this.recentFrom = undefined;
    this.drain();
  }

  private connect(src: Source, fresh = false, queryFrom = Infinity) {
    const watch = src.follow(this.feed, {
      ...grouped((why, notify) => this.ctx.bad(this.key, why, notify)),
      up: () => {
        if (this.src === src) void this.fill(fresh, queryFrom);
        queryFrom = Infinity;
        fresh = false;
      },
      down: (why, retry) => {
        if (this.src !== src) return;
        this.cancel();
        this.deliver();
        this.update("down", why, retry);
      },
      items: (items) => {
        if (this.candidate?.src === src && items.length) {
          this.cancel();
          this.follow?.stop(true);
          this.follow = this.candidate.watch;
          this.candidate = undefined;
          this.src = src;
          mergeItems(this.type, this.buffer, items);
          void this.fill();
        } else if (this.src === src) this.receive(items);
      }
    });
    if (src !== this.src) {
      this.candidate = { src, watch, due: this.ctx.now() + 30000 };
      this.ctx.wake(this.candidate.due);
    } else this.follow = watch;
  }

  start(fresh = false, queryFrom = Infinity) {
    if (!this.follow) {
      this.update("filling");
      this.connect(this.src, fresh, queryFrom);
    } else if (this.past === "recent" || this.state.is === "error") this.deliver();
    else if (this.state.is === "live" || this.filling) void this.fill();
  }

  change(src: Source) {
    this.candidate?.watch.stop(true);
    this.candidate = undefined;
    const rollback = src.version.n < this.src.version.n;
    const live = (s: Source) => s.version.manifest.gives[this.feed.output]?.live;
    if (rollback || !this.follow || !live(this.src) || !live(src)) {
      this.disconnect();
      this.src = src;
      if (rollback) this.reset();
      if (this.from !== Infinity || this.waiting.size) this.start(!rollback);
    } else if (src !== this.src) this.connect(src);
  }

  disconnect() {
    this.cancel();
    this.current = undefined;
    this.saved = -Infinity;
    this.follow?.stop(true);
    this.follow = undefined;
    this.candidate?.watch.stop(true);
    this.candidate = undefined;
  }

  override tick() {
    super.tick();
    if (!this.active) return;
    const now = this.ctx.now();
    if (this.retry <= now) void this.fill();
    else this.ctx.wake(this.retry);
    if (!this.candidate) return;
    if (this.candidate.due > now) return this.ctx.wake(this.candidate.due);
    this.candidate.watch.stop(true);
    this.candidate = undefined;
    const why = "新版 30 秒没有数据，保留旧版，请检查订阅";
    this.ctx.store.event(this.key, why, "machine");
    this.update(this.state.is, why, this.state.retryAt);
  }

  override send() {
    if (this.state.is !== "filling") super.send();
  }
}
