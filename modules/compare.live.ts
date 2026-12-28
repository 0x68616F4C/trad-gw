import { expect, test } from "bun:test";
import { openBox } from "../src/box/index";
import { openNet } from "../src/net/index";
import { checkItem, kind } from "../src/kinds/index";
import type { Item } from "../src/base/types";
import manifest from "./okx/manifest.json";

test.skipIf(process.env.GW_LIVE !== "1")("逐根比对公开行情、Python 均线和布林带", async () => {
  const dir = import.meta.dir;
  const host = dir + "/../src/box/host.ts";
  const net = openNet();
  const gate = { module:"okx", goes:manifest.goes, allowed:new Set(["www.okx.com"]) };
  const box = await openBox({exec:[process.execPath,host],reads:[host],http:r=>net.http(gate,r)});
  const timeout = setTimeout(()=>{net.close(); void box.close();},27500);
  try {
    const now = Date.now(), to = Math.floor(now/60000)*60000 - 600000, from = to-3000*60000;
    const params = {symbol:"BTC-USDT-SWAP",period:"1m"};
    const load = async (name:string)=>box.load(await Bun.file(dir+"/"+name+"/module.js").text());
    await load("okx");
    const rows = await box.history({output:"candle",params,from,to,now});
    const k = kind("candle@1")!;
    if (!Array.isArray(rows) || !rows.every((x): x is Item=>!checkItem(k,params,x)))
      throw Error("请检查返回的 K 线字段");
    expect(rows.length).toBe(3000);
    const calc = async (name:string) => {
      await load(name);
      return box.calc({output:name,inputs:{bars:rows},params:name==="ema"?{length:20}:{length:20,multiplier:2},now});
    };
    const ema = await calc("ema"), boll = await calc("boll");
    // 独立取固定 250 根一页，避免与模块共享翻页边界和字段转换。
    const pages:unknown[] = [];
    for (let end=to; end>from; end-=250*60000) {
      const url = "https://www.okx.com/api/v5/market/history-candles?bar=1m&instId=BTC-USDT-SWAP&limit=250&after="+end;
      const r = await net.http(gate,{url});
      expect(r.status).toBe(200);
      pages.push(JSON.parse(r.body));
    }
    const result = Bun.spawnSync(["python3",dir+"/reference.py"],{
      stdin:Buffer.from(JSON.stringify({pages,from,to,bars:rows,ema,boll})),timeout:2000
    });
    if (result.exitCode !== 0) throw Error("请核对原始行情和计算结果："+result.stderr.toString());
    console.log(result.stdout.toString());
  } finally {
    clearTimeout(timeout);
    net.close();
    await box.close();
  }
},30000);
