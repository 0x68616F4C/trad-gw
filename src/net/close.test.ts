import { test, expect } from "bun:test";
import { openFake } from "../../test/fake/index.ts";

test("握手、重试、HTTP 等待期间关闭后，子进程自己退出", async () => {
  const fake = openFake();
  fake.delay(60000);
  const code = `
    import { openNet } from "./index.ts";
    const net = openNet({dial: () => "${fake.origin}"});
    const gate = { module:"x", allowed:new Set(["a.test"]), goes:{http:["a.test/*"],socket:["a.test"]} };
    const on = { up(){}, down(){}, text(){} };
    net.join(gate,{url:"wss://a.test/open"},on);
    const ask = {url:"https://a.test/data"};
    const jobs = Promise.allSettled([net.http(gate,ask),net.http(gate,ask)]);
    const retry = openNet({dial: () => { throw Error("模拟拨号失败") }});
    retry.join(gate,{url:"wss://a.test/retry"},on);
    await Bun.sleep(150);
    retry.close();
    net.close();
    net.close();
    await jobs;
  `;
  const child = Bun.spawn([process.execPath,"-e",code], {cwd:import.meta.dir,stderr:"inherit"});
  const deadline = setTimeout(() => child.kill(), 2500);
  try {
    expect(await child.exited).toBe(0);
    expect(fake.requests.length).toBe(2);
  } finally {
    clearTimeout(deadline);
    await fake.close();
  }
});
