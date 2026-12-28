import type { Item, Span } from "../base";
import { identity } from "../kinds";
import type { Store } from "../store";
import { events } from "./history";
import { Slot, type Client } from "./slot";

const windowMs = 600000;
const margin = 1000;

export abstract class Listening extends Slot {
  private line?: ReturnType<Store["listen"]>;
  private since?: number;
  private lastHeard = 0;
  private due = Infinity;
  private polled?: Span;
  private trusted = false;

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

  protected get past() {
    return this.type.keep !== "now" && (this.output.past ?? true);
  }
  private get output() { return this.src.version.manifest.gives[this.feed.output]!; }
  private get trustKey() {
    return JSON.stringify(["sampled",this.feed.module,this.src.version.n,this.feed.output]);
  }

  override get always() { return super.always; }
  override set always(on: boolean) {
    if (on === this.always) return;
    super.always = on;
    if (this.type.keep !== "now" || this.since === undefined) return;
    this.end();
    this.begin(this.ctx.now());
    this.resume();
  }

  protected begin(time: number) {
    if (this.width || !this.output.live) return;
    this.since = this.lastHeard = time;
    this.trusted = !this.past || !this.ctx.store.setting(this.trustKey);
  }

  protected heard(at: number) {
    this.lastHeard = Math.max(at,this.lastHeard);
    if (this.state.is !== "filling") this.line?.heard(this.lastHeard);
  }

  protected poll(span: Span) {
    if (this.type.keep === "now" && !this.always) return;
    const [a,b] = span;
    if (!this.polled || a > this.polled[1] || a < this.polled[0]) {
      this.line?.stop();
      this.line = this.ctx.store.listen(this.feed,this.src.version.n,a,0);
      if (this.since !== undefined) this.since = Math.max(this.since,a);
    }
    this.polled = span;
    this.line?.heard(b);
    if (this.state.is !== "filling") for (const c of this.clients) c.on.past([], [span]);
  }

  protected resume() {
    if (this.since === undefined || (this.type.keep === "now" && !this.always)) return;
    if (this.output.live === "socket" && this.trusted) {
      this.line ??= this.ctx.store.listen(this.feed,this.src.version.n,this.since,margin);
      this.line.heard(this.lastHeard);
    }
    if (this.past && this.due === Infinity) {
      this.due = this.since + windowMs;
      this.ctx.wake(this.due);
    }
  }

  protected end() {
    if (!this.polled) this.line?.heard(this.lastHeard);
    this.line?.stop();
    this.line = this.polled = this.since = undefined;
    this.due = Infinity;
  }

  override notify(c: Client) {
    if (this.width) return super.notify(c);
    // 快照替换图上的推测尾段，断线、退回和发现漏报时都可能缩短。
    const covers = this.covers([c.from,Infinity]);
    const since = this.output.live === "socket" ? (this.trusted ? this.since : null) : undefined;
    c.on.state({...this.state,covers,since});
  }

  override tick() {
    super.tick();
    const now = this.ctx.now();
    if (this.due <= now) {
      this.due = now + 3600000;
      if (this.wanted && this.state.is === "live") void this.verify(now);
    }
    this.ctx.wake(this.due);
  }

  private async verify(now: number) {
    const {store} = this.ctx;
    const gen = this.generation, by = this.src.version.n;
    const from = Math.max(this.since!,now-windowMs);
    const to = this.output.live === "socket" ? this.lastHeard : this.polled?.[1];
    if (!to || to <= from + 2*margin) return;
    const range: Span = [from,Math.min(now,to)-margin];
    const result = await events(this.src,this.feed,range).catch(() => null);
    if (!result?.cover || gen !== this.generation || !this.wanted) return;
    const [lo,hi] = result.cover;
    const key = (x: Item) => identity(this.type,x);
    const seen = new Set(store.read(this.feed,[lo,hi],{by}).map(key));
    const extra = result.items.filter(x => {
      if (x.final === false || seen.has(key(x))) return false;
      seen.add(key(x));
      return true;
    });
    if (extra.length) {
      store.add(this.feed,by,extra);
      this.publish(extra);
    }
    // recent 最早那一毫秒可能被分页截断，边界行照存，不用来判漏报。
    store.cover(this.feed,by,result.cover);
    const missing = extra.filter(x => x.at >= lo+margin && x.at < hi);
    if (missing.length && this.trusted) this.sampled(missing);
    else for (const c of this.clients) c.on.past([], [result.cover]);
  }

  private sampled(missing: Item[]) {
    const first = missing.reduce((t,x) => Math.min(t,x.at),Infinity);
    const why = this.key+" 第 "+this.src.version.n+" 版实时漏了 "+missing.length+" 条，第一条 "+
      new Date(first).toISOString()+"，请改成定时取或换频道";
    this.ctx.store.setting(this.trustKey,why);
    this.ctx.error(this.feed.module,why);
    for (const slot of this.ctx.slots.values()) {
      if (!(slot instanceof Listening) || slot.trustKey !== this.trustKey) continue;
      slot.trusted = false;
      if (slot.output.live === "socket") {
        slot.line?.discard();
        slot.line = undefined;
      }
      slot.update(slot.state.is,slot.state.why,slot.state.retryAt);
    }
  }
}
