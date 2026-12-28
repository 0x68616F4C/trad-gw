import { test, expect, afterEach, jest } from "bun:test";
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

test("并发放行前重新核对排队期间撤销的批准", async () => {
  const { net, fake, log } = setup();
  fake.delay(250);
  const allowed = new Set(gate.allowed);
  const first = net.http(gate,one);
  const second = net.http({...gate,allowed},one);
  allowed.clear();
  await expect(second).rejects.toThrow("批准");
  await first;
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
  const { net, fake, log } = setup();
  fake.delay(60000);
  jest.useFakeTimers();
  try {
    const first = net.http(gate,one);
    jest.advanceTimersByTime(20000);
    await expect(first).rejects.toThrow("20 秒");
  } finally { jest.useRealTimers() }
  const before = log.length;
  const pending = Promise.allSettled([net.http(gate,two),net.http(gate,two)]);
  while (log.length === before) await Bun.sleep(5);
  net.close();
  expect((await pending).map(r => r.status)).toEqual(["rejected","rejected"]);
  await expect(net.http(gate,one)).rejects.toThrow("关闭");
});

test("回拨一小时不让后续请求多等一小时", async () => {
  let time = Date.now();
  const { net, log } = setup(() => time);
  await net.http(gate,one);
  time -= 3600000;
  const second = net.http(gate,one).catch(() => null);
  await Bun.sleep(350);
  expect(log).toHaveLength(2);
  expect(log[1]!.at-log[0]!.at).toBeGreaterThanOrEqual(118);
  expect(await second).not.toBeNull();
});

test("同站八个慢请求最多四个并发，起步相隔至少 120 毫秒", async () => {
  const { net, fake, log } = setup();
  fake.delay(800);
  const jobs = Promise.allSettled(Array.from({length:8},()=>net.http(gate,one)));
  await Bun.sleep(630);
  expect(log).toHaveLength(4);
  expect((await jobs).every(x=>x.status==="fulfilled")).toBeTrue();
  expect(log).toHaveLength(8);
  for (let i=1;i<8;i++) expect(log[i]!.at-log[i-1]!.at).toBeGreaterThanOrEqual(118);
  expect(log[4]!.at-log[0]!.at).toBeGreaterThanOrEqual(795);
});

test("已有并发时 429 让全站等，其他模块也不能抢跑", async () => {
  const { net, fake, log } = setup();
  fake.delay(180);
  fake.reply(429,"0.4");
  const jobs = Promise.all([net.http(gate,one),net.http(gate,one),
    net.http({...gate,module:"other"},one)]);
  await jobs;
  expect(log).toHaveLength(4);
  expect(log[1]!.at-log[0]!.at).toBeLessThan(180);
  expect(log[2]!.at-log[0]!.at).toBeGreaterThanOrEqual(578);
  expect(log[3]!.at-log[2]!.at).toBeGreaterThanOrEqual(118);
});

test("收回许可立刻中止已到站的请求",async()=>{
  const {net,fake,log}=setup();
  fake.delay(3000);
  // 内核取数时名字带版本号，收回时只给模块名。
  const pending=net.http({...gate,module:gate.module+"@3"},one);
  for(let i=0;i<100&&!log.length;i++)await Bun.sleep(5);
  expect(log).toHaveLength(1);
  net.revoke(gate.module,"one.test");
  await expect(pending).rejects.toThrow("收回");
});
