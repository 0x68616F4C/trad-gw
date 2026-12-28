import { test, expect, afterEach, spyOn } from "bun:test";
import { openFake } from "../../test/fake/index.ts";
import { openNet, type Gate, type Joined } from "./index.ts";

const host = "market.test";
const gate = (name = host): Gate => ({
  module: "fake", allowed: new Set([name]), goes: { socket: [name], http: [name + "/bars", name + "/data/*"] }
});
const ask = { url: "https://market.test/bars" };
const say = (symbol: string) => ({
  url: "wss://market.test/feed", ping: "ping",
  join: JSON.stringify(["+", "book", symbol]), leave: JSON.stringify(["-", "book", symbol])
});
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!() });
function start() {
  const fake = openFake({ every: 10 });
  let time = Date.now();
  const net = openNet({ now: () => time, dial: () => fake.origin });
  const timers = spyOn(globalThis,"setInterval");
  cleanup.push(fake.close, net.close, () => timers.mockRestore());
  const up: number[] = [], down: number[] = [], texts: string[] = [];
  const on = {
    up(_: string, epoch: number) { up.push(epoch) },
    down(_: string, why: string, retry: number) { down.push(retry - time) },
    text(_: string, epoch: number, text: string) { texts.push(text) }
  };
  return { fake, net, up, down, on, texts, advanceClock(ms:number){time+=ms}, advance(ms: number) {
    time += ms;
    // 推进模拟时钟时同时唤醒连接层，长退避不用按真实秒数等待。
    for (const [fn,period] of timers.mock.calls) if (period === 1000) fn();
  } };
}
async function until(ok: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await Bun.sleep(5);
  }
  throw Error("等待超时，请检查连接状态");
}

test("校验先于拨号，包括规范化后的 IP、路径和请求头", async () => {
  const { net, fake, on } = start();
  for (const name of ["localhost", "a.localhost.", "127.0.0.1", "0x7f000001", "[::1]", "user:pass@market.test", "market.test:444", host]) {
    const g = gate(new URL("https://" + name).hostname);
    if (name === host) g.allowed = new Set();
    await expect(net.http(g, { url: "https://" + name + "/bars" })).rejects.toThrow();
    expect(() => net.join(g, { url: "wss://" + name }, on)).toThrow();
  }
  for (const url of ["http://market.test/bars", ask.url+"2", "https://market.test/data/../secret", "https://other.test/bars"])
    await expect(net.http(gate(), { url })).rejects.toThrow();
  const g = gate();
  g.goes = { http: [], socket: [] };
  await expect(net.http(g, ask)).rejects.toThrow();
  await expect(net.http(gate(), { ...ask, headers: { Host: "other.test" } })).rejects.toThrow();
  expect(() => net.join(g, say("A"), on)).toThrow();
  expect(() => net.join(gate(), { url: "ws://market.test" }, on)).toThrow();
  expect(fake.requests).toHaveLength(0);
});

test("两个订阅只分发一次，最后离开五秒才关", async () => {
  const { fake, net, on, advance, texts } = start();
  const a = net.join(gate(), say("A"), on);
  const b = net.join(gate(), say("B"), on);
  await until(() => texts.length >= 4);
  expect(new Set(texts).size).toBe(texts.length);
  expect(fake.opens).toBe(1);
  a.leave();
  await until(() => fake.symbols.join() === "B");
  texts.length = 0;
  await until(() => texts.length > 3);
  expect(texts.slice(-2).every(t => t.includes('"B"'))).toBeTrue();
  b.leave();
  advance(4999);
  await Bun.sleep(150);
  const c = net.join(gate(), say("C"), on);
  await until(() => fake.symbols.join() === "C");
  expect(fake.opens).toBe(1);
  c.leave();
  advance(5000);
  await until(() => !fake.connected);
});

test("断线、静默、睡醒都重订；心跳和指数退避", async () => {
  const { fake, net, on, advance, up, down } = start();
  net.join(gate(), say("A"), on);
  await until(() => fake.symbols.length === 1);
  fake.disconnect();
  await until(() => down.length === 1);
  advance(999);
  await Bun.sleep(130);
  expect(fake.opens).toBe(1);
  advance(1);
  await until(() => fake.opens === 2 && fake.symbols.length === 1);
  fake.silent(true);
  await Bun.sleep(30);
  for (let i = 0; i < 9; i++) {
    advance(5000);
    await Bun.sleep(120);
    if (i === 3) expect(fake.pings).toBe(1);
  }
  await until(() => down.length === 2);
  advance(1000);
  await until(() => fake.opens === 3 && fake.symbols.length === 1);
  advance(60000);
  await until(() => down.length === 3);
  advance(1000);
  await until(() => fake.opens === 4 && fake.symbols.length === 1);
  expect(up).toEqual([1,2,3,4]);
  expect(down).toEqual([1000,1000,1000]);
  fake.disconnect();
  await until(() => down.length === 4);
  for (const delay of [1000,2000,4000,8000,16000,30000,30000]) {
    fake.reply(503);
    const n = down.length;
    expect(down.at(-1)).toBe(delay);
    advance(delay);
    await until(() => down.length > n);
  }
});

test("200 次交错操作，以最后还在的订阅为准", async () => {
  const { net, fake, on } = start();
  const active = new Map<string, Joined>();
  let seed = 19;
  for (let i = 0; i < 200; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223 >>> 0;
    const symbol = String(seed % 13), sub = active.get(symbol);
    if (!sub) active.set(symbol, net.join(gate(), say(symbol), on));
    else if (seed % 3) { sub.leave(); active.delete(symbol) }
    else sub.again();
    if (i % 25 === 20) await Bun.sleep(8);
  }
  await until(() => fake.symbols.sort().join() === [...active.keys()].sort().join());
  expect(fake.opens).toBe(1);
});

test("二进制、超长文字都不交给模块", async () => {
  const { net, fake, on, down, texts, advance } = start();
  fake.silent();
  net.join(gate(),say("A"),on);
  await until(() => fake.symbols.length === 1);
  fake.send(new Uint8Array([1,2]));
  await until(() => down.length === 1);
  advance(1000);
  await until(() => fake.opens === 2 && fake.symbols.length === 1);
  fake.huge();
  await until(() => down.length === 2);
  expect(texts).toEqual([]);
});

test("重连前撤销批准，不能再发握手请求", async () => {
  const { net, fake, on, down, advance } = start();
  const allowed = new Set([host]);
  net.join({...gate(),allowed},say("A"),on);
  await until(() => fake.symbols.length === 1);
  fake.disconnect();
  await until(() => down.length === 1);
  allowed.clear();
  advance(1000);
  await until(() => down.length === 2);
  expect(fake.requests.length).toBe(1);
});

test("相同订阅有两个使用者，先走的不能退掉另一份", async () => {
  const { net, fake, on, texts } = start();
  const a = net.join(gate(),say("A"),on);
  net.join(gate(),say("A"),on);
  await until(() => texts.length >= 2);
  a.leave();
  a.again();
  await Bun.sleep(60);
  expect(fake.symbols).toEqual(["A"]);
  expect(texts.length).toBeGreaterThan(2);
});

test("握手期间撤销批准，不发送订阅", async () => {
  const { net, fake, on, up } = start();
  fake.delay(80);
  const allowed = new Set([host]);
  net.join({...gate(),allowed},say("A"),on);
  await until(() => fake.requests.length === 1);
  allowed.clear();
  await until(() => fake.opens === 1);
  await Bun.sleep(50);
  expect(fake.symbols).toEqual([]);
  expect(up).toEqual([]);
});

test("时钟回拨后，空闲连接仍按期关闭", async () => {
  const { net, fake, on, advance } = start();
  const sub = net.join(gate(),say("A"),on);
  await until(() => fake.symbols.length === 1);
  sub.leave();
  advance(-3600000);
  await Bun.sleep(150);
  advance(5000);
  await until(() => !fake.connected);
});

test("地址规范化只放行已经声明和批准的目标", async () => {
  const { net, fake, on } = start();
  for (const name of ["market.test.","//@market.test","@market.test","other.test@market.test","market.test@other.test",
    "market.test\\@other.test","mar\nket.test","market.test%2fother.test","xn--bcher-kva.test","bücher.test"]) {
    await expect(net.http(gate(),{url:"https://"+name+"/bars"})).rejects.toThrow();
    expect(() => net.join(gate(),{url:"wss://"+name+"/ws"},on)).toThrow();
  }
  await expect(net.http(gate(),{url:"https://market.test/data/%2f..%2fsecret"})).rejects.toThrow();
  expect(fake.requests).toHaveLength(0);
  await net.http(gate(),{url:"HTTPS://MARKET.TEST:443/bars"});
  expect(fake.requests).toHaveLength(1);
});

test("断线回调中关闭连接层，不能再通知已经移除的订阅", async () => {
  const { net, fake, on, down } = start();
  let closed = false;
  net.join(gate(),say("A"),{...on,down() { net.close(); closed = true }});
  net.join(gate(),say("B"),on);
  await until(() => fake.symbols.length === 2);
  fake.disconnect();
  await until(() => closed);
  expect(down).toEqual([]);
});

test("两人共享同一订阅，断线重连只发一次订阅", async () => {
  const { net, fake, on, down, texts, advance } = start();
  fake.speed(0);
  net.join(gate(),say("A"),on);
  net.join(gate(),say("A"),on);
  await until(() => texts.length > 0);
  fake.disconnect();
  await until(() => down.length === 2);
  advance(1000);
  await until(() => texts.length >= 2);
  await Bun.sleep(50);
  expect(texts).toHaveLength(2);
  expect(fake.opens).toBe(2);
});

test("睡醒后消息先于秒表，旧连接不能跨过睡眠", async()=>{
  const {fake,net,on,down,texts,advanceClock}=start();
  net.join(gate(),say("A"),on);
  await until(()=>texts.length>0);
  fake.silent();
  await Bun.sleep(30);
  const before=texts.length;
  advanceClock(60000);
  fake.send("pong");
  await until(()=>down.length>0 || texts.length>before);
  expect(texts.length).toBe(before);
  expect(down).toEqual([1000]);
});

test("原生 pong 刷新连接存活时间，不送给模块解码",async()=>{
  const {fake,net,on,advance,down,texts}=start();
  let beats=0;
  net.join(gate(),{url:"wss://market.test/feed"},{...on,pong(){beats++}});
  await until(()=>fake.connected===1);
  for(let i=0;i<3;i++){
    for(let j=0;j<4;j++)advance(5000);
    await until(()=>beats===i+1);
  }
  expect(down).toEqual([]);
  expect(texts).toEqual([]);
});
