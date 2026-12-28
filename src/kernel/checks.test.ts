import { expect, test } from "bun:test";
import { openNet } from "../net/index";
import { check, type Report } from "./check";

async function probe(spec: object, code: string) {
  const net = openNet();
  const manifest = { name: "ma", title: "试算", about: "检查样本", ...spec };
  const report: Report = { n: 1, ok: false, live: false, checks: [] };
  try {
    await check({ name: "ma", manifest, code, net, now: () => 1700000012345,
      signal: new AbortController().signal, allowed: new Set() }, report);
    return report.checks.find(x => !x.ok)?.say;
  } finally {
    net.close();
  }
}

function calc(body: string) {
  const need = { kind: "candle@1", before: 26 };
  return probe({
    needs: { a: need, b: need },
    gives: { line: { kind: "value@1", params: {}, try: {} } },
  }, 'return {calc({inputs:{a,b}}){' + body + '}}');
}

test("ma 用下一根，截短后同一条的值变了", async () => {
  expect(await calc(`return a.map((x,i)=>({at:x.at,v:{value:
    (x.v.close+(a[i+1]??x).v.close)/2}}))`))
    .toMatch(/at=.*整段.*value.*T=.*value.*更早的数据/);
  expect(await calc(`if (a.every((x,i)=>x.v.close===b[i].v.close)) throw Error("两路输入相同");
    return a.map((x,i)=>({at:x.at,v:{value:(x.v.close+b[i].v.close)/2}}))`)).toBeUndefined();
});

test("补到更早那根上的点会漏推，放在算出它的那一根才行", async () => {
  const line = (at: string) => `return b.slice(26).map((x,i)=>({at:${at},v:{value:x.v.close-a[i].v.close}}))`;
  expect(await calc(line("a[i].at"))).toMatch(/at=.*整段.*T=.*没有.*算出它的那一根/);
  expect(await calc(line("x.at"))).toBeUndefined();
});

function candles(fields: string) {
  return probe({
    goes: { http: [], socket: [] },
    gives: { bars: { kind: "candle@1", unit: "元", params: { period: ["1m"] }, try: { period: "1m" } } },
  }, `return {history({from}){return Array.from({length:600},(_,i)=>{
    const at=from+i*60000;
    return {at,known:at+60000,v:{open:10,close:10,low:10,high:11,${fields}}}
  })}}`);
}

test("成交均价越界，允许小额舍入", async () => {
  expect(await candles("volume:2,turnover:12")).toMatch(/at=.*列序.*张数.*币数/);
  expect(await candles("volume:0.000001,turnover:0.000011009")).toBeUndefined();
});

test("有波动不能报零量，平价零量和无量来源可以", async () => {
  expect(await candles("volume:0")).toMatch(/缺值.*拒收.*volume/);
  expect(await candles("high:10,volume:0,turnover:0")).toBeUndefined();
  expect(await candles("")).toBeUndefined();
});
