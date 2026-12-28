import { test, expect } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { draw, dark, light, type Scene, type Layer } from "./index";
import { ticks } from "./scale";

function scene(n = 3, as: Layer["as"] = "candles"): Scene {
  const items = Array.from({ length: n }, (_, i) => ({
    at: i * 1000,
    known: (i + 1) * 1000,
    v: {
      open: 101 + i,
      high: 104 + i,
      low: 99 + i,
      close: 102 + i,
      volume: 20 + i,
      value: i - 1,
      lower: i,
      mid: i + 1,
      upper: i + 2,
      price: 12 + i,
      size: i + 2,
      side: "buy",
    },
  }));
  const to = Math.max(n, 1) * 1000;
  return {
    w: 700,
    h: 900,
    ratio: 1,
    title: "测试",
    theme: dark,
    view: { from: 0, to },
    panes: [{ layers: [{ as, name: "图", unit: "元", items, covers: [[0, to]] }] }],
    state: { tone: "live", text: "实时" },
    marks: [],
  };
}
const first = (s: Scene) => s.panes[0]!.layers[0]!;
function trace(s: Scene) {
  const calls: unknown[][] = [];
  const ctx = createCanvas(s.w, s.h).getContext("2d");
  const layout = draw(
    new Proxy(ctx, {
      get(target, key) {
        if (key === "measureText") return (t: string) => ({ width: t.length * 8 });
        return (...args: unknown[]) => {
          calls.push([key, ...args.map((v) => (typeof v === "number" ? +v.toFixed(4) : v))]);
          Reflect.apply(Reflect.get(target, key), target, args);
        };
      },
      set(target, key, value) {
        calls.push([key, value]);
        return Reflect.set(target, key, value);
      },
    }),
    s,
  );
  return { layout, calls, labels: calls.filter((c) => c[0] === "fillText").map((c) => c[1]) };
}
test("单位不同即使没数据也不能叠", () => {
  const s = scene(0);
  s.panes[0]!.layers.push({ ...first(s), unit: "币" });
  expect(() => trace(s)).toThrow(/换算.*分/);
});
test("光标按原始区间命中，缺口不借邻居", () => {
  const s = scene(3000);
  s.ratio = 2;
  const { xOf, timeAt, plot, paneAt } = trace(s).layout;
  expect(timeAt(xOf(1567000))).toBeCloseTo(1567000);
  expect(paneAt(plot.y + 1)).toBe(0);
  expect(paneAt(0)).toBeNull();
  for (const t of [1567000, 1567999]) {
    s.cursor = { x: xOf(t), y: plot.y + 100 };
    const labels = trace(s).labels;
    expect(Number(String(labels[labels.indexOf("收") + 1]).replaceAll(",", ""))).toBe(1669);
  }
  first(s).covers = [
    [0, 1567000],
    [1568000, 3000000],
  ];
  expect(trace(s).labels).not.toContain("收");
});
test("刻度间距够且为整步", () => {
  for (const range of [1e-9, 0.003, 2.5, 14, 100, 8000, 1e8]) {
    const { step, values } = ticks(-range, range, 540);
    expect([1, 2, 2.5, 5]).toContain(+(step / 10 ** Math.floor(Math.log10(step))).toFixed(5));
    expect((step * 270) / range).toBeGreaterThanOrEqual(40);
    expect(values.length).toBeGreaterThan(1);
  }
});
test("密集时按像素画，极值保留", () => {
  const s = scene(3000);
  first(s).items[1]!.v.high = 10000;
  first(s).items[2]!.v.low = -10000;
  const {
    layout: { plot },
    calls,
  } = trace(s);
  const rects = calls.filter((c) => c[0] === "fillRect" && c[3] === 1 && c[1] === plot.x);
  expect(rects.some((c) => Number(c[4]) > plot.h * 0.8)).toBeTrue();
  expect(calls.filter((c) => c[0] === "fillRect").length).toBeLessThan(plot.w * 2 + 100);
});
for (const as of ["candles", "volume", "line", "bars", "band", "dots"] as const) {
  test(as + " 调用快照和退化数据", () => {
    const s = scene(5, as);
    first(s).covers = [
      [0, 2000],
      [3000, 5000],
    ];
    // 只截取数据裁剪区，不依赖系统时区、字体和坐标轴。
    const { calls } = trace(s);
    const start = calls.findIndex((c) => c[0] === "clip");
    expect(start).toBeGreaterThan(0);
    expect(
      calls.slice(
        start,
        calls.findIndex((c, i) => i > start && c[0] === "restore"),
      ),
    ).toMatchSnapshot();
    for (const n of [0, 1, 5]) {
      const flat = scene(n, as);
      flat.theme = light;
      for (const item of first(flat).items) for (const k in item.v) if (k !== "side") item.v[k] = 0;
      expect(
        trace(flat)
          .calls.flat()
          .every((v) => typeof v !== "number" || Number.isFinite(v)),
      ).toBeTrue();
    }
  });
}
test("微价读数和游标价格标签避让", () => {
  const s = scene(100);
  for (const [i, item] of first(s).items.entries()) {
    const v = (713 + i) * 1e-8;
    item.v = { open: v, high: v + 1e-8, low: v - 1e-8, close: v };
  }
  const { layout, calls, labels } = trace(s);
  expect(labels).toContain("0.00000812");
  const price = calls.find((c) => c[0] === "fillText" && c[1] === "0.00000812")!;
  for (const offset of [-22, -1, 0, 12, 25, 55, 111]) {
    s.cursor = { x: layout.xOf(10500), y: Number(price[3]) + offset };
    const axis = trace(s)
      .calls.filter((c) => c[0] === "fillText" && Number(c[2]) > layout.plot.x + layout.plot.w)
      .map((c) => Number(c[3]))
      .sort((a, b) => a - b);
    for (let i = 1; i < axis.length; i++) expect(axis[i]! - axis[i - 1]!).toBeGreaterThanOrEqual(20);
  }
});
test("三个相邻标记在两端也不重叠", () => {
  const s = scene(300);
  for (const at of [0, 145000, 297000]) {
    s.marks = ["测试甲", "测试乙", "测试丙"].map((text, i) => ({ at: at + i * 1000, text }));
    const {
      calls,
      layout: { plot },
    } = trace(s);
    const boxes = calls.filter((c) => c[0] === "rect" && c[4] === 26);
    expect(boxes).toHaveLength(3);
    let prev = plot.x;
    for (const b of boxes) {
      expect(Number(b[1])).toBeGreaterThanOrEqual(prev);
      prev = Number(b[1]) + Number(b[3]);
      expect(prev).toBeLessThanOrEqual(plot.x + plot.w);
    }
  }
});
test("无覆盖不画旧值，空字段指出修复位置", () => {
  const s = scene();
  first(s).covers = [];
  expect(trace(s).labels).toContain("尚未收取");
  first(s).covers = [[0, 3000]];
  first(s).items[0]!.v.high = null;
  expect(() => trace(s)).toThrow(/high.*有限数字/);
});
for (const [n, limit] of [
  [300, 4],
  [3000, 10],
] as const) {
  test(`1600×1000 两格 ${n} 根的帧中位数低于 ${limit} 毫秒`, () => {
    const s = scene(n);
    s.w = 1600;
    s.h = 1000;
    s.panes.push({ layers: [{ ...first(s), name: "成交量", as: "volume", unit: "币" }] });
    const g = createCanvas(s.w, s.h).getContext("2d");
    const samples: number[] = [];
    for (let i = 0; i < 51; i++) {
      const start = performance.now();
      draw(g, s);
      // 强制提交延迟的绘制，避免只测到命令入队。
      g.getImageData(0, 0, 1, 1);
      if (i >= 10) samples.push(performance.now() - start);
    }
    expect(samples.sort((a, b) => a - b)[20]!).toBeLessThan(limit);
  });
}
test("两段各只有一根时，影线仍落在各自覆盖内", () => {
  const s = scene(20);
  const l = first(s);
  l.items = [l.items[0]!, l.items[19]!];
  l.covers = [
    [0, 1000],
    [19000, 20000],
  ];
  const { calls, layout } = trace(s);
  const wicks = calls
    .slice(calls.findIndex((c) => c[0] === "clip"))
    .filter((c) => c[0] === "fillRect" && c[3] === 1);
  expect(wicks.map((c) => c[1])).toEqual([500, 19500].map((t) => Math.floor(layout.xOf(t))));
});
test("来源没有成交量，成交量那格空着，不报错", () => {
  const s = scene();
  s.panes.push({ layers: [{ ...first(s), name: "成交量", as: "volume", unit: "币",
    items: first(s).items.map((x) => { const { volume: _, ...v } = x.v; return { ...x, v }; }) }] });
  expect(() => trace(s)).not.toThrow();
});
test("乱序输入按时间画，不改调用方的数据", () => {
  const s = scene(5);
  const expected = trace(s).calls;
  first(s).items.reverse();
  expect(trace(s).calls).toEqual(expected);
  expect(first(s).items[0]!.at).toBe(4000);
});

test("乱序跨缺口时仍按时间归段", () => {
  const s = scene(4, "line");
  first(s).covers = [[0, 1000], [2000, 4000]];
  const ordered = trace(s).calls;
  first(s).items.reverse();
  expect(trace(s).calls).toEqual(ordered);
});

test("只统计可见且已覆盖的成交额，缺一条就整层改画成交量", () => {
  const s = scene(4, "volume");
  s.view.from = 1000;
  first(s).covers = [[1000, 2000], [3000, 4000]];
  first(s).items[1]!.v.turnover = 0;
  first(s).items[3]!.v.turnover = 456;
  expect(trace(s).labels).toContain("成交额");
  expect(trace(s).labels).toContain("456");
  delete first(s).items[1]!.v.turnover;
  expect(trace(s).labels).toContain("成交量");
  expect(trace(s).labels).toContain("23");
});

test("费率图例按光标选择结算间隔",()=>{
  const s=scene(2,"bars");
  first(s).items=[4,8].map((hours,i)=>({at:i*1000,known:i*1000,v:{hours,rate:0.001}}));
  const {layout,calls}=trace(s);
  expect(calls.flat().join(" ")).toContain("8 小时");
  s.cursor={x:layout.xOf(500),y:120};
  expect(trace(s).calls.flat().join(" ")).toContain("4 小时");
});

test("K 线读数旁保留清单图例",()=>{
  const s=scene();
  first(s).name="现货行情";
  expect(trace(s).labels).toContain("现货行情");
});

test("窄图同根多条长标记逐行摆放，不相互遮住",()=>{
  const s=scene(20);
  s.w=400;
  s.marks=Array.from({length:7},()=>({at:19000,text:"1h · 回落后企稳 48940.5"}));
  const {calls,layout:{plot}}=trace(s);
  const boxes=calls.filter(c=>c[0]==="rect" && c[4]===26).map(c=>c.slice(1,4).map(Number));
  expect(boxes).toHaveLength(7);
  for(const [i,b] of boxes.entries()){
    expect(b[0]!).toBeGreaterThanOrEqual(plot.x);
    expect(b[0]!+b[2]!).toBeLessThanOrEqual(plot.x+plot.w+0.001);
    for(const a of boxes.slice(0,i))
      expect(Math.abs(a[1]!-b[1]!)>=26 || a[0]!+a[2]!<=b[0]! || b[0]!+b[2]!<=a[0]!).toBeTrue();
  }
});
