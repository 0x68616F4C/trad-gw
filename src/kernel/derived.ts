import type { Item, Span } from "../base/index";
import { identity } from "../kinds/index";
import type { Source } from "./source";
import { Slot, type Plan, type State } from "./slot";

function near(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number")
    return Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => near(x, b[i]));
  return false;
}

function agrees(a: Item, b?: Item) {
  if (!b || a.at !== b.at || a.id !== b.id || a.known !== b.known || a.final !== b.final) return false;
  const keys = Object.keys(a.v);
  return keys.length === Object.keys(b.v).length && keys.every((k) => near(a.v[k], b.v[k]));
}

export class Derived extends Slot {
  private inputs = new Map<string, Slot>();
  private rows: Item[] = [];
  private retained = Infinity;
  private dirtyAt = Infinity;
  private recursive = false;
  private dirty = false;
  private computing = false;
  private next = 0;

  read([a, b]: Span) {
    return this.rows.filter((x) => x.at >= a && x.at < b);
  }

  covers(span: Span) {
    let spans = [span];
    for (const child of this.inputs.values()) spans = spans.flatMap((s) => child.covers(s));
    return spans;
  }

  override deliver() {
    if ([...this.clients].some((c) => c.until > c.from && c.from < this.retained)) {
      this.schedule(-Infinity);
    } else super.deliver();
  }

  private ranges() {
    const starts = new Map<Slot, number>();
    for (const [name, child] of this.inputs) {
      const before = this.src.version.manifest.needs![name]!.before ?? 0;
      const from = this.from - before * child.width;
      starts.set(child, Math.min(from, starts.get(child) ?? Infinity));
    }
    for (const [child, from] of starts) child.parents.set(this, from);
    return starts.keys();
  }

  start() {
    if (this.state.is !== "live") this.update("filling");
    for (const [name, p] of Object.entries(this.p.inputs)) this.inputs.set(name, this.ctx.get(p));
    for (const child of this.ranges()) child.need();
    this.schedule(-Infinity);
  }

  override shrink() {
    for (const child of this.ranges()) child.release();
  }

  async lookup([from, to]: Span, plan: Plan) {
    const src = this.src;
    const input: Record<string, Item[]> = Object.create(null);
    let covers: Span[] = [[from, to]];
    let state: State = this.state;
    let next: number | null = null;
    const results = await Promise.all(Object.entries(plan.inputs).map(async ([name, p]) => {
      const child = this.ctx.get(p);
      const before = src.version.manifest.needs![name]!.before ?? 0;
      const result = await child.query(this.key, [from - before * child.width, to], p);
      return { name, result, child, before };
    }));
    for (const { result } of results) {
      if (result.next !== null && result.next < to) next = to = result.next;
    }
    for (const { name, result, child, before } of results) {
      const rows = next === null ? result.items : result.items.filter((x) => x.at < to);
      input[name] = this.prepend(child, from, before, rows);
      covers = covers.flatMap(([a, b]) => result.covers
        .filter(([x, y]) => x < b && y > a)
        .map(([x, y]): Span => [Math.max(a, x), Math.min(b, y)]));
      if (result.state.is === "down") state = { ...result.state, why: "等待 " + name + "：" + result.state.why };
    }
    const rows = await src.calc(this.feed, input);
    return this.answer(rows.filter((x) => x.at >= from && x.at < to), covers, state, next);
  }

  private prepend(child: Slot, from: number, before: number, xs: Item[]) {
    if (!before || child.width || child.feed.from) return xs;
    return this.ctx.store.read(child.feed, [-Infinity, from], { last: before }).concat(xs);
  }

  override schedule(at = Infinity) {
    if (!this.active) return;
    this.dirty = true;
    this.dirtyAt = Math.min(this.dirtyAt, at);
    this.ctx.flush(this.next);
    for (const [name, child] of this.inputs) {
      const { is, why, retryAt } = child.state;
      if (is === "down" || is === "error" || is === "off") {
        this.update(is === "error" ? "error" : "down", `等待 ${name}：${why ?? "上游已停止"}`, retryAt);
        break;
      }
    }
  }

  override async materialize(span: Span): Promise<Item[]> {
    if (span[0] >= this.retained) return this.read(span);
    const rows = await this.calculate(this.from, span[1]);
    return rows.filter((x) => x.at >= span[0]);
  }

  private async calculate(from: number, to: number) {
    const input: Record<string, Item[]> = Object.create(null);
    for (const [name, child] of this.inputs) {
      const before = this.src.version.manifest.needs![name]!.before ?? 0;
      const xs = await child.materialize([from - before * child.width, to]);
      input[name] = this.prepend(child, from, before, xs);
    }
    const rows = await this.src.calc(this.feed, input);
    return rows.filter((x) => x.at >= from && x.at < to);
  }

  private ready() {
    return [...this.inputs.values()].every((input) => input.state.is === "live");
  }

  private async compute() {
    if (!this.ready() || this.from === Infinity) return;
    const at = this.dirtyAt;
    const gen = this.generation;
    this.dirtyAt = Infinity;
    this.dirty = false;
    this.computing = true;
    try {
      const old = this.rows;
      const anchor =
        this.width && !this.recursive ? old.findLast((x) => x.at < at && x.final !== false) : undefined;
      let start = anchor?.at ?? this.from;
      let rows = await this.calculate(start, Infinity);
      // 有限预热还原不了重叠点时，后续必须从原起点重放。
      if (anchor && !agrees(anchor, rows[0])) {
        this.recursive = true;
        start = this.from;
        rows = await this.calculate(start, Infinity);
      }
      if (!this.active || gen !== this.generation || !this.ready()) return;
      const baseline = new Map(old.map((x) => [identity(this.type, x), x]));
      this.rows = rows;
      this.retained = start;
      this.publish(
        rows.filter((x) => x.at >= at && JSON.stringify(x) !== JSON.stringify(baseline.get(identity(this.type, x))))
      );
      this.deliver();
      if (this.state.is !== "live") this.update("live");
      if (rows.length > 4) {
        this.rows = rows.slice(-4);
        this.retained = this.rows[0]!.at;
      }
    } catch (e) {
      if (this.active && gen === this.generation) this.update("error", String(e));
    } finally {
      if (gen === this.generation) {
        this.computing = false;
        this.next = Date.now() + 250;
        this.ctx.flush(Date.now());
      }
    }
  }

  change(src: Source) {
    if (src === this.src && this.state.is !== "off") return;
    this.generation++;
    this.computing = false;
    this.src = src;
    this.next = 0;
    this.recursive = false;
    if (this.from !== Infinity) this.start();
  }

  disconnect() {
    this.computing = false;
    for (const child of this.inputs.values()) {
      child.parents.delete(this);
      if (!child.wanted) child.stop();
      else child.release();
    }
    this.inputs.clear();
    this.dirty = false;
  }

  override send() {
    if (this.dirty && !this.computing) {
      if (Date.now() >= this.next) void this.compute();
      else this.ctx.flush(this.next);
    }
    if (!this.computing) super.send();
  }
}
