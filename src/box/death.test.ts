import { expect, test } from "bun:test";
import { args, command, run, past } from "./fixture.ts";
import { openBox } from "./index.ts";

async function dies(code: string, reason: RegExp) {
  const box = await openBox({ exec: [process.execPath, "-e", code], reads: [] });
  try {
    await expect(box.load("")).rejects.toThrow(reason);
    expect(await box.gone).toMatch(reason);
  } finally { await box.close() }
}

test("退出、截断、伪造回答、巨行", async () => {
  await dies("process.exit(7)", /退出.*7/);
  await dies('process.kill(process.pid,"SIGKILL")', /SIGKILL/);
  await dies('process.stdout.write("{")', /半行/);
  await dies('console.log(JSON.stringify({id:1,result:1}))', /协议/);
  await dies('process.stdout.write("a".repeat(20e6))', /过大/);
});

test("超时、内存、关闭互相独立", async () => {
  const good = await run("return {calc(){return 42}}");
  const loop = await run("return {calc(){for(;;){}}}");
  const big = await run("return {calc(){this.data=new Uint8Array(100e6).fill(1);return new Promise(()=>{})}}", {memory: 40});
  try {
    await Promise.all([
      dies('process.stdout.write("{");setInterval(()=>{},1000)', /超时/),
      dies('setInterval(()=>{},1000)', /超时/),
      expect(loop.calc(args)).rejects.toThrow(/超时/),
      expect(big.calc(args)).rejects.toThrow(/内存/),
      expect(good.calc(args)).resolves.toBe(42),
    ]);
    expect(await loop.gone).toContain("超时");
    expect(await big.gone).toContain("内存");
    expect(await good.calc(args)).toBe(42);
  } finally { await Promise.all([loop.close(), big.close(), good.close()]) }
  expect(await good.gone).toContain("关");
}, 8000);

test("限制响应大小和 http 次数", async () => {
  let n = 0;
  const box = await run(`return {
    calc(){return "x".repeat(100e6)},
    async history(a,gw){for(;;)await gw.json("https://example.com/")}
  }`, { http: async () => { n++; return {status:200,body:"{}"} } });
  try {
    await expect(box.calc(args)).rejects.toThrow(/过大|内存/);
    await expect(box.history(past)).rejects.toThrow(/次数/);
    expect(n).toBeLessThanOrEqual(512);
  } finally { await box.close() }
});

test("伪造当前编号也要过协议检查", async () => {
  for (const fields of [
    '"result":1e999',
    '"result":[{"v":{"ask":[[1,1e999]]}}]',
    '"result":[[{"__proto__":{}}]]',
    '"result":' + "[".repeat(100) + "]".repeat(100),
    '"result":{"__proto__":{}}',
    '"result":0,"error":"冲突"',
    '"http":{"url":42}',
    '"http":{"url":"https://test.invalid/","headers":{"a":42}}',
    '"http":{"url":"https://test.invalid/","method":"DELETE"}',
  ]) {
    let count = 0;
    const code = `for await (const data of Bun.stdin.stream()){
      const {id}=JSON.parse(new TextDecoder().decode(data));
      console.log('{"id":"'+id+'",${fields}}')
    }`;
    const box = await openBox({exec:[process.execPath,"-e",code],reads:[],http:async()=>{
      count++;
      return {status:200,body:"{}"};
    }});
    try {
      await expect(box.history(past)).rejects.toThrow(/协议/);
      expect(count).toBe(0);
    } finally { await box.close() }
  }
});
