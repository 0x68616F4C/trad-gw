import { expect, test } from "bun:test";
import { openFake } from "../../test/fake/index";
import { openStore } from "../store/index";
import { openNet } from "../net/index";
import { openModules } from "./modules";

const cases: Record<string, RegExp> = {
  "no-page": /600.*100.*翻页/,
  "too-far": /边界|区间/,
  zero: /close.*0/,
  early: /at.*周期/,
  seconds: /毫秒/,
  known: /known.*收盘/,
  unfinished: /走完|final/,
  reversed: /low|high/,
  received: /at.*收到/,
  unstable: /volume/,
};
for (const [bad, reason] of Object.entries(cases)) {
  test("拒绝 " + bad, async () => {
    const now = () => 1700000012345;
    const fake = openFake({ now, every: 10 });
    const store = openStore(":memory:", now);
    const net = openNet({ dial: () => fake.origin });
    const code = await Bun.file(import.meta.dir + "/../../test/fake/bad/" + bad + ".js").text();
    const http = net.http;
    if (bad === "zero") {
      net.http = async (gate, req) => {
        const res = await http(gate, req);
        const rows = JSON.parse(res.body);
        rows[0][4] = null;
        return { ...res, body: JSON.stringify(rows) };
      };
    }
    const m = openModules({ store, net, now, approve: async () => "yes" });
    store.permit("bad", "market.test");
    const manifest = {
      symbols: {"*":"元"},
      name: "bad",
      title: "错误样本",
      about: "取数",
      goes: { http: ["market.test/bars"], socket: ["market.test"] },
      gives: {
        candles: {
          kind: "candle@1",
          params: { symbol: "text", period: ["1m"] },
          try: { symbol: "A", period: "1m" },
          ...(bad === "received" ? { live: "socket" } : {}),
        },
      },
    };
    try {
      const report = await m.submit("a", { name: "bad", manifest, code });
      expect(report.ok).toBeFalse();
      expect(report.live).toBeFalse();
      if (bad === "too-far") expect(fake.requests.length).toBe(7);
      if (bad === "no-page") expect(fake.requests.length).toBe(2);
      expect(report.checks.at(-1)?.say).toMatch(reason);
      expect(store.active("bad")).toBeNull();
    } finally {
      await m.close();
      net.close();
      store.close();
      await fake.close();
    }
  });
}

const hour = 3600000;
const end = 480000 * hour;
const code = await Bun.file(import.meta.dir + "/../../test/fake/module.js").text();

async function history(hide: (at: number, request: number) => boolean, elapsed = 180000) {
  const now = () => end + elapsed;
  const fake = openFake({ now });
  const store = openStore(":memory:", now);
  const net = openNet({ dial: () => fake.origin });
  const http = net.http;
  const spans: number[][] = [];
  net.http = async (gate, req) => {
    const reply = await http(gate, req);
    const q = new URL(req.url).searchParams;
    spans.push([Number(q.get("from")), Number(q.get("to"))]);
    const rows: number[][] = JSON.parse(reply.body);
    const visible = rows.filter((row) => !hide(row[0]!, spans.length));
    return { ...reply, body: JSON.stringify(visible) };
  };
  const m = openModules({ store, net, now, approve: async () => "yes" });
  const out = { kind: "candle@1", params: { symbol: "text", period: ["1h"] }, try: { symbol: "A", period: "1h" } };
  const manifest = {
    symbols: {"*":"元"},
    name: "thin",
    title: "新币",
    about: "测试",
    goes: { http: ["market.test/bars"], socket: [] },
    gives: { candles: out },
  };
  store.permit("thin", "market.test");
  try {
    const report = await m.submit("a", { name: "thin", manifest, code });
    return { report, spans };
  } finally {
    await m.close();
    net.close();
    store.close();
    await fake.close();
  }
}

test("上市前和中间缺口分别问一次，仍为空时通过", async () => {
  const { report, spans } = await history((at) => at < end - 100 * hour || at === end - 20 * hour);
  expect(spans.slice(1, -1)).toEqual([[end - 600 * hour, end - 100 * hour], [end - 20 * hour, end - 19 * hour]]);
  expect(report.live).toBeTrue();
  expect(report.checks.find((c) => c.what.includes("给得全"))?.say).toMatch(/少了 501 根.*单独问过也没有/);
});

test("单独再问才有的历史数据要退回", async () => {
  const { report, spans } = await history((at, n) => n === 1 && at === end - 5 * hour);
  expect(spans[1]).toEqual([end - 5 * hour, end - 4 * hour]);
  expect(report.live).toBeFalse();
  expect(report.checks.at(-1)?.say).toMatch(/单独.*翻页/);
});

test("整点后历史暂缺一根，稳定性和新鲜度都不误判", async () => {
  for (const cutoff of [1, 2, Infinity]) {
    const { report } = await history((at, n) => n <= cutoff && at === end - hour, 30000);
    expect(report.live).toBeTrue();
    expect(report.checks.some((c) => c.say.includes("2 分钟"))).toBeTrue();
  }
});

test("整点超过两分钟，单独再问出现的上一根仍然算漏页", async () => {
  const { report } = await history((at, n) => n === 1 && at === end - hour, 120001);
  expect(report.live).toBeFalse();
  expect(report.checks.at(-1)?.say).toMatch(/单独.*翻页/);
});
