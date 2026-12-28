import { test, expect, afterEach } from "bun:test";
import { openFake } from "../../test/fake/index.ts";
import { openNet } from "./index.ts";

const gate = {
  module:"market", allowed:new Set(["one.test","two.test"]),
  goes:{ http:["one.test/api/*","two.test/api/*"], socket:["one.test"] }
};
const one = { url:"https://one.test/api/one" };
const two = { url:"https://two.test/api/two" };
const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!() });
function setup(now = Date.now) {
  const fake = openFake();
  const net = openNet({ dial: () => fake.origin, now });
  cleanup.push(fake.close,net.close);
  return { net, fake, log: fake.requests };
}

test("302 只到原地址，跳转目标收到零次请求", async () => {
  const { net, fake, log } = setup();
  const other = openFake();
  cleanup.push(other.close);
  fake.reply(302, other.origin + "/secret");
  await expect(net.http(gate,one)).rejects.toThrow(other.origin);
  fake.reply(302, other.origin + "/secret");
  const down = Promise.withResolvers<void>();
  net.join(gate, {url:"wss://one.test/ws"}, { text(){}, up(){}, down(){ down.resolve() } });
  await down.promise;
  expect(log).toHaveLength(2);
  expect(other.requests).toHaveLength(0);
});

test("429 等完整一秒，同站排队，另一站先完成", async () => {
  const { net, fake, log } = setup();
  fake.reply(429,"1");
  const first = net.http(gate,one);
  const second = net.http(gate,{ ...one, method:"POST", body:"x" });
  while (!log.length) await Bun.sleep(5);
  await net.http(gate,two);
  expect(log).toHaveLength(2);
  await Promise.all([first,second]);
  expect(log.map(x => x.method)).toEqual(["GET","GET","GET","POST"]);
  expect(log[1]!.url).toEndWith("/api/two");
  expect(log[2]!.at-log[0]!.at).toBeGreaterThanOrEqual(1000);
  expect(log[3]!.at-log[2]!.at).toBeGreaterThanOrEqual(118);
});

test("慢响应结束前同站不并发，排队期间撤销批准", async () => {
  const { net, fake, log } = setup();
  fake.delay(250);
  const allowed = new Set(gate.allowed);
  const first = net.http(gate,one);
  const second = net.http({...gate,allowed},one);
  await Bun.sleep(170);
  expect(log.length).toBe(1);
  allowed.clear();
  await first;
  await expect(second).rejects.toThrow("批准");
  expect(log.length).toBe(1);
});

test("418 只重试三次；大响应中断", async () => {
  const { net, fake, log } = setup();
  for (let i=0;i<4;i++) fake.reply(418,"0");
  expect((await net.http(gate,one)).status).toBe(418);
  expect(log).toHaveLength(4);
  fake.reply(200);
  await expect(net.http(gate,two)).rejects.toThrow("10 MB");
});

test("20 秒超时，关闭会同时打断在途请求和排队", async () => {
  let time = Date.now();
  const { net, fake, log } = setup(() => time);
  fake.delay(60000);
  const first = net.http(gate,one);
  while (!log.length) await Bun.sleep(5);
  time += 20000;
  await expect(first).rejects.toThrow("20 秒");
  const pending = Promise.allSettled([net.http(gate,two),net.http(gate,two)]);
  while (log.length < 2) await Bun.sleep(5);
  net.close();
  expect((await pending).map(r => r.status)).toEqual(["rejected","rejected"]);
  await expect(net.http(gate,one)).rejects.toThrow("关闭");
});
