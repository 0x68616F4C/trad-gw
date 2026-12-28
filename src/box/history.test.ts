import { expect, jest, test } from "bun:test";
import { past, run } from "./fixture";

test("等待 HTTP 不占计算时间，收到回答后连续计算只给 5 秒", async () => {
  const waiting = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<{status:number;body:string}>();
  const resumed = Promise.withResolvers<void>();
  const box = await run(`return {async history(a,gw){
    await gw.json("https://market.test"); console.log("继续"); return new Promise(()=>{});
  }}`,{http:()=>{waiting.resolve();return reply.promise},log:()=>resumed.resolve()});
  jest.useFakeTimers();
  try {
    let done = false;
    const result = box.history(past).catch(e=>{done=true;return String(e)});
    await waiting.promise;
    jest.advanceTimersByTime(90000);
    await Promise.resolve();
    expect(done).toBeFalse();
    reply.resolve({status:200,body:"{}"});
    await resumed.promise;
    jest.advanceTimersByTime(4999);
    await Promise.resolve();
    expect(done).toBeFalse();
    jest.advanceTimersByTime(1);
    expect(await result).toContain("超时");
  } finally { jest.useRealTimers(); await box.close() }
});

test("一直等待 HTTP，整个 history 满 5 分钟仍终止", async () => {
  const waiting = Promise.withResolvers<void>();
  const box = await run('return {history(a,gw){return gw.json("https://market.test")}}',
    {http:()=>{waiting.resolve();return new Promise(()=>{})}});
  jest.useFakeTimers();
  try {
    let done = false;
    const result = box.history(past).catch(e=>{done=true;return String(e)});
    await waiting.promise;
    jest.advanceTimersByTime(299999);
    await Promise.resolve();
    expect(done).toBeFalse();
    jest.advanceTimersByTime(1);
    expect(await result).toContain("5 分钟");
  } finally { jest.useRealTimers(); await box.close() }
});
