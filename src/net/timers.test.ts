import { expect, jest, test } from "bun:test";
import { openNet } from "./index";
import { openFake } from "../../test/fake/index";

test("二十条连接共用一个秒表，空闲全部关闭后停表", async () => {
  const fake = openFake({every:0});
  const net = openNet({dial:()=>fake.origin});
  const gate = {module:"m",allowed:new Set(["a.test"]),goes:{http:[],socket:["a.test"]}};
  const on = {up(){},down(){},text(){}};
  jest.useFakeTimers();
  try {
    const before = jest.getTimerCount();
    const subs = Array.from({length:20},(_,i)=>net.join(gate,{url:"wss://a.test/"+i},on));
    expect(jest.getTimerCount()-before).toBe(1);
    for (const sub of subs) sub.leave();
    jest.advanceTimersByTime(4999);
    expect(jest.getTimerCount()-before).toBe(1);
    jest.advanceTimersByTime(1);
    expect(jest.getTimerCount()).toBe(before);
  } finally { net.close(); jest.useRealTimers(); await fake.close() }
});
