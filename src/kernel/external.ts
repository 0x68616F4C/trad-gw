import type { Item, Span } from "../base/index";
import { identity } from "../kinds/index";
import { closedSpan, confirmPast, order, retryable } from "./history";
import { grouped } from "./issues";
import { Slot, type Client } from "./slot";
import type { Source } from "./source";

type Watch = ReturnType<Source["follow"]>;

export class External extends Slot {
  private follow?: Watch;
  private candidate?: { src: Source; watch: Watch; due: number };
  private current?: Item;
  private saved = -Infinity;
  private buffer = new Map<string, Item>();
  private filling = false;
  private again = false;
  private retry = Infinity;
  private delay = 5000;

  private ranges: Span[] = [];
  private cursor = 0;

  override need(from: number, to = Infinity) {
    if (this.follow || to > this.edge()) return super.need(from, to);
    // 并发查询可以相隔很远，只补实际有人要的区间。
    if (this.ranges.some(([a, b]) => a <= from && b >= to)) return;
    this.ranges.push([from, to]);
    this.from = Math.min(this.from, from);
    this.to = Math.max(this.to, to);
    void this.fill();
  }

  private get past() {
    return this.src.version.manifest.gives[this.feed.output]?.past !== false && this.type.keep !== "now";
  }

  read(span: Span) {
    const last = typeof this.type.keep === "number" && !this.always ? this.type.keep : undefined;
    const rows = this.ctx.store.read(this.feed, span, { last });
    const x = this.current;
    if (x && x.at >= span[0] && x.at < span[1]) {
      const end = rows.at(-1);
      if (!end || end.at < x.at) rows.push(x);
      else if (end.at === x.at && this.type.keep === "now") rows[rows.length - 1] = x;
    }
    return rows;
  }

  covers([a, b]: Span): Span[] {
    return this.ctx.store
      .covers(this.feed)
      .filter(([x, y]) => x < b && y > a)
      .map(([x, y]) => [Math.max(x, a), Math.min(y, b)]);
  }

  override cache(c: Client) {
    const range: Span = [c.from, Infinity];
    const cached = this.read(range);
    if (!cached.length) return;
    this.last(cached);
    c.until = c.from;
    c.on.past(cached, this.covers(range));
  }

  private save(items: Item[], history?: Span) {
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
      if (finals.length) {
        const count = store.add(this.feed, by, finals);
        if (!count && !history && items.length === 1) return;
      }
      if (history && !this.width) store.cover(this.feed, by, history);
      else {
        let run: Span | undefined;
        for (const x of finals.sort(order)) {
          const end = x.at + (this.width || 1);
          if (run && x.at <= run[1]) run[1] = Math.max(run[1], end);
          else {
            if (run) store.cover(this.feed, by, run);
            run = [x.at, end];
          }
        }
        if (run) store.cover(this.feed, by, run);
      }
    }
    for (const x of items) {
      if (this.current && (this.current.at > x.at || (x.final === false && this.current.known > x.known))) continue;
      this.current = x.final === false || this.type.keep === "now" ? x : undefined;
    }
    this.publish(items);
  }

  private receive(items: Item[]) {
    if (this.state.is === "filling") {
      for (const x of items) this.buffer.set(identity(this.type, x), x);
      return;
    }
    const prev = this.state.last;
    this.save(items);
    if (this.state.is !== "live" || !this.width || prev === null || !this.past) return;
    if (items.some((x) => x.at > prev && this.ctx.store.gaps(this.feed, [prev, x.at]).length)) {
      this.update("down", "实时缺了一段，正在补取", this.ctx.now());
      void this.fill();
    }
  }

  private async fetchGaps(gen: number, fresh: boolean) {
    if (!this.historical || !this.ranges.length) {
      return this.fillSpan(gen, fresh, [this.from, this.to]);
    }
    while (this.cursor < this.ranges.length) {
      await this.fillSpan(gen, false, this.ranges[this.cursor]!);
      if (gen !== this.generation) return;
      this.cursor++;
    }
  }

  private async fillSpan(gen: number, fresh: boolean, range: Span) {
    const { store, now, bad } = this.ctx;
    const [from, to] = closedSpan(this.feed, range, this.width, now());
    if (!this.past || from >= to) return;
    const gaps = store.gaps(this.feed, [from, to]);
    if (fresh && !gaps.some((s) => s[1] === to)) gaps.push([Math.max(from, to - (this.width || 1000)), to]);
    for (const [lo, hi] of gaps) {
      const size = this.width ? this.width * 3000 : hi - lo;
      for (let start = lo; start < hi; start += size) {
        const span: Span = [start, Math.min(start + size, hi)];
        const result = await confirmPast(this.src, this.feed, span, now());
        if (!this.active || gen !== this.generation) return;
        for (const why of result.bad) bad(this.key, why);
        for (const empty of result.empty) store.cover(this.feed, this.src.version.n, empty);
        this.save(result.items, result.bad.length ? undefined : span);
      }
    }
  }

  private async fill(fresh = false) {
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
        await this.fetchGaps(gen, fresh);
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
    if (this.buffer.size) {
      this.save([...this.buffer.values()]);
      this.buffer.clear();
    }
    this.deliver();
    if (failure) this.update("error", failure, Number.isFinite(this.retry) ? this.retry : undefined);
    else this.update("live");
    this.ctx.flush(Date.now());
  }

  private cancel() {
    this.generation++;
    this.filling = false;
    this.retry = Infinity;
    this.buffer.clear();
  }

  private connect(src: Source, fresh = false) {
    const watch = src.follow(this.feed, {
      ...grouped((why, notify) => this.ctx.bad(this.key, why, notify)),
      up: () => {
        if (this.src === src) void this.fill(fresh);
        fresh = false;
      },
      down: (why, retry) => {
        if (this.src !== src) return;
        this.cancel();
        this.update("down", why, retry);
      },
      items: (items) => {
        if (this.candidate?.src === src && items.length) {
          this.cancel();
          this.follow?.stop(true);
          this.follow = this.candidate.watch;
          this.candidate = undefined;
          this.src = src;
          for (const x of items) this.buffer.set(identity(this.type, x), x);
          void this.fill();
        } else if (this.src === src) this.receive(items);
      }
    });
    if (src !== this.src) {
      this.candidate = { src, watch, due: this.ctx.now() + 30000 };
      this.ctx.wake(this.candidate.due);
    } else this.follow = watch;
  }

  start(fresh: boolean) {
    if (!this.follow && !this.historical) {
      this.ranges = [];
      this.cursor = 0;
      this.update("filling");
      this.connect(this.src, fresh);
    } else if (this.historical || this.state.is === "live" || this.filling) void this.fill();
    else if (this.state.is === "error") this.deliver();
  }

  change(src: Source) {
    this.candidate?.watch.stop(true);
    this.candidate = undefined;
    if (this.state.is === "off" || !this.follow || !this.p.out.live) {
      this.disconnect();
      this.src = src;
      this.start(!this.historical);
    } else if (src !== this.src) this.connect(src);
  }

  disconnect() {
    this.cancel();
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
    this.ctx.store.event(this.key, why);
    this.update(this.state.is, why, this.state.retryAt);
  }

  override send() {
    if (this.state.is !== "filling") super.send();
  }
}
