import { expect, spyOn, test } from "bun:test";
import { PassThrough } from "node:stream";
import { feedKey } from "../base";
import * as chart from "../draw";
import { openTerm } from "../term";
import { screen } from "./screen";
import { Series } from "./series";
import { View } from "./view";

test("行情断开时画灰色旧图，时间用最后一条行情的已知时间，补齐前不显示实时",async()=>{
  const term=await openTerm({input:new PassThrough(),output:new PassThrough(),env:{SSH_TTY:"test"}});
  const draw=spyOn(chart,"draw");
  try {
    const feed={module:"fake",output:"candles",params:{period:"1m"}};
    const s=new Series(feed,{kind:"candle@1",params:{},unit:"元",live:"socket"},1);
    const at=6000000, known=at+23000;
    s.add([{at,known,final:false,v:{open:100,high:105,low:99,close:104,volume:17}}]);
    const view=new View();
    view.reset(60000,false,820,known);
    const modules=new Map([[feed.module,{name:feed.module,title:"K线",about:"",gives:{candles:s.out}}]]);
    const paint=screen(term,view,modules);
    term.picture=async()=>{};
    const frame=async()=>{
      await paint({block:"chart",title:"测试",panes:[{layers:[{as:"candles",feed}]}]},new Map([[feedKey(feed),s]]),"");
      return draw.mock.calls.at(-1)![1];
    };
    s.state={is:"down",last:at,why:"连接中断，将自动重试"};
    const stale=await frame();
    expect(stale.state.tone).toBe("stale");
    expect(stale.state.text).toContain("K 线断开，正在重连，停在 "+new Date(known).toTimeString().slice(0,5));
    expect(stale.panes[0]?.layers[0]?.items).toEqual(s.items);
    s.state={is:"filling",last:at};
    expect((await frame()).state.tone).toBe("filling");
    s.state={is:"live",last:at};
    for (const [delay,close] of [[90000,104],[61000,102]] as const)
      s.add([{at,known:at+delay,v:{open:100,high:105,low:99,close,volume:17}}]);
    const live=await frame();
    expect(live.state.text).toBe("实时");
    expect(live.panes[0]!.layers[0]!.items.map(x=>x.v.close)).toEqual([102]);
  } finally {draw.mockRestore();term.close();}
});
