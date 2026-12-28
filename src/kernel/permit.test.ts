import { expect, test } from "bun:test";
import { openStore } from "../store/index";
import { openNet } from "../net/index";
import { type Approver, openModules } from "./modules";
import { openFake } from "../../test/fake/index";

const ask = { name: "reader", title: "行情", hosts: ["market.test"], why: "取历史" };
test("三次批准串行，拒绝留事件，弹不了不留记录", async () => {
  const store = openStore(":memory:");
  const net = openNet();
  let busy = 0;
  let peak = 0;
  const replies = ["yes", "no", "cannot"] as const;
  let i = 0;
  const approve: Approver = async () => {
    peak = Math.max(peak, ++busy);
    await Bun.sleep(5);
    busy--;
    return replies[i++]!;
  };
  const m = openModules({ store, net, now: Date.now, approve });
  try {
    const results = await Promise.all([1, 2, 3].map((n) => m.propose("a", { ...ask, name: "m" + n })));
    expect(results.map((r) => r.ok)).toEqual([true, false, false]);
    expect(results[1]!.say).not.toBe(results[2]!.say);
    expect(peak).toBe(1);
    expect(store.permits("m1")[0]?.host).toBe("market.test");
    expect(store.permits("m2")).toHaveLength(0);
    expect(store.permits("m3")).toHaveLength(0);
    expect(store.events()).toHaveLength(2);
    expect(store.events()[0]?.action).toContain("market.test");
    expect(store.events()[1]?.action).toContain("拒绝 m2");
  } finally {
    await m.close();
    net.close();
    store.close();
  }
});

test("权限、清单、缺函数均在联网前退回，失败版本保留", async () => {
  const fake = openFake();
  const store = openStore(":memory:");
  const net = openNet({ dial: () => fake.origin });
  const m = openModules({ store, net, now: Date.now, approve: async () => "yes" });
  const goes = { http: ["market.test/bars"], socket: [] };
  const spec = {
    name: ask.name,
    title: "行情",
    about: "行情",
    goes,
    gives: { price: { kind: "price@1", unit: "元", params: {}, try: {} } },
  };
  const code = 'return {history(a,gw){return gw.json("https://market.test/bars")}}';
  const submit = (manifest: unknown) => m.submit("a", { name: ask.name, manifest, code });
  try {
    expect((await submit(spec)).checks.at(-1)?.say).toContain("market.test");
    await m.propose("a", ask);
    expect((await submit({ ...spec, goes: { ...goes, socket: ["other.test"] } })).checks.at(-1)?.say).toContain(
      "other.test",
    );
    expect((await submit({ ...spec, needs: { a: { kind: "price@1" } } })).checks.at(-1)?.say).toContain("goes");
    expect((await submit({ ...spec, gives: { price: { ...spec.gives.price, live: "socket" } } })).checks.at(-1)?.say)
      .toContain("live");
    expect((await submit({ ...spec, gives: { bad: { kind: "no" } } })).ok).toBeFalse();
    expect(store.versions(ask.name)).toHaveLength(5);
    expect(fake.requests).toHaveLength(0);
    expect(store.active(ask.name)).toBeNull();
    expect(() => m.rollback("user", ask.name, 1)).toThrow();
  } finally {
    await m.close();
    net.close();
    store.close();
    await fake.close();
  }
});

test("批准列表按排队时的域名固定，异常等同无法弹窗，非法地址不弹窗", async () => {
  const store = openStore(":memory:");
  const net = openNet();
  const calls: string[][] = [];
  const m = openModules({
    store,
    net,
    now: Date.now,
    approve: async (p) => {
      calls.push(p.hosts);
      if (calls.length === 1) throw Error("没有窗口");
      return "yes";
    },
  });
  try {
    const hosts = ["allowed.test"];
    const a = m.propose("a", ask);
    const b = m.propose("b", { ...ask, hosts });
    hosts.push("other.test");
    expect((await a).ok).toBeFalse();
    expect((await b).ok).toBeTrue();
    expect(calls).toEqual([["market.test"], ["allowed.test"]]);
    for (const value of ["127.0.0.1", "127.1", "localhost", "user@market.test", "market.test/path", "a.\nb"]) {
      expect((await m.propose("b", { ...ask, hosts: [value] })).ok).toBeFalse();
    }
    expect(calls).toHaveLength(2);
    expect(store.permits(ask.name).map((p) => p.host)).toEqual(["allowed.test"]);
  } finally {
    await m.close();
    net.close();
    store.close();
  }
});

test("清单逐字段验证，错误清单不触发模块加载和联网", async () => {
  const store = openStore(":memory:");
  const fake = openFake();
  const net = openNet({ dial: () => fake.origin });
  const m = openModules({ store, net, now: Date.now, approve: async () => "yes" });
  const out = { kind: "candle@1", params: { period: ["1m"] }, try: { period: "1m" } };
  const spec = {
    name: "reader",
    title: "读",
    about: "读",
    goes: { http: ["market.test/bars"], socket: [] },
    gives: { bars: out },
  };
  store.permit("reader", "market.test");
  const cases: [unknown, string][] = [
    [{ ...spec, name: "abc" }, "name"],
    [{ ...spec, goes: { ...spec.goes, http: ["market.test/*/extra"] } }, "http"],
    [{ ...spec, gives: {} }, "gives"],
    [{ ...spec, gives: { bars: { ...out, try: undefined } } }, "try"],
    [{ ...spec, gives: { bars: { ...out, try: { period: "2m" } } } }, "period"],
    [{ ...spec, gives: { bars: { ...out, live: { every: 0 } } } }, "every"],
    [{ ...spec, gives: { bars: { ...out, params: { period: { oneOf: ["1m"], default: "2m" } } } } }, "default"],
    [{ ...spec, gives: { bars: { ...out, kind: "value@1" } } }, "unit"],
    [{ ...spec, extra: "?" }, "extra"],
  ];
  try {
    for (const [manifest, key] of cases) {
      const report = await m.submit("a", { name: "reader", manifest, code: "throw Error('不该执行')" });
      expect(report.checks).toHaveLength(1);
      expect(report.checks[0]?.ok).toBeFalse();
      expect(report.checks[0]?.say).toContain(key);
    }
    expect(fake.requests).toHaveLength(0);
  } finally {
    await m.close();
    net.close();
    store.close();
    await fake.close();
  }
});

test("已批准直接返回，队首重查许可，只弹新增域名", async () => {
  const store = openStore(":memory:");
  const net = openNet();
  const calls: string[][] = [];
  store.permit(ask.name, "market.test");
  const m = openModules({
    store,
    net,
    now: Date.now,
    approve: async (p) => {
      calls.push(p.hosts);
      await Bun.sleep(5);
      return "yes";
    },
  });
  try {
    const full = await m.propose("a", ask);
    expect(full).toEqual({ ok: true, say: "这些网站已经获批，可以提交模块" });
    expect(calls).toHaveLength(0);
    const requests = [["market.test", "one.test"], ["one.test", "two.test"], ["two.test"]];
    const results = await Promise.all(requests.map((hosts) => m.propose("a", { ...ask, hosts })));
    expect(results.at(-1)?.say).toBe("这些网站已经获批，可以提交模块");
    expect(calls).toEqual([["one.test"], ["two.test"]]);
    expect(store.events()).toHaveLength(2);
  } finally {
    await m.close();
    net.close();
    store.close();
  }
});

test("换版后旧批准失效，队列里的申请不再弹窗", async () => {
  const store = openStore(":memory:");
  const net = openNet();
  const entered = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<"yes">();
  let calls = 0;
  const m = openModules({store, net, now:Date.now, approve:() => { calls++; entered.resolve(); return reply.promise }});
  try {
    const first = m.propose("a", ask);
    const second = m.propose("b", {...ask, name:"other"});
    await entered.promise;
    await m.close();
    reply.resolve("yes");
    expect((await first).ok).toBeFalse();
    expect((await second).ok).toBeFalse();
    expect(calls).toBe(1);
    expect(store.grants()).toEqual([]);
  } finally { net.close(); store.close() }
});
