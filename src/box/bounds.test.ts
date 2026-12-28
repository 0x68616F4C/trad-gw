import { expect, test } from "bun:test";
import { openBox } from "./index";
import { args, past, run } from "./fixture";

test("陌生编号和数百万项的短结果都在协议层拒绝", async () => {
  for (const [payload,reason] of [
    ['JSON.stringify({id:"never",result:null})',/未知/],
    ["JSON.stringify({id,result:Array(2000000).fill(0)})",/过大/],
  ] as const) {
    const code = `for await (const chunk of Bun.stdin.stream()) {
      const {id}=JSON.parse(new TextDecoder().decode(chunk));
      console.log(${payload});
    }`;
    const box = await openBox({exec:[process.execPath,"-e",code],reads:[]});
    try {
      await expect(box.calc(args)).rejects.toThrow(reason);
      expect(await box.gone).toMatch(reason);
    } finally { await box.close() }
  }
});

test("关闭时拒绝等待中的调用，迟到的 HTTP 不再写管道", async () => {
  const start = Promise.withResolvers<void>();
  const response = Promise.withResolvers<{status:number;body:string}>();
  const box = await run('return {history(a,gw){return gw.json("https://market.test/")}}',
    {http: () => { start.resolve(); return response.promise }});
  try {
    const job = Promise.allSettled([box.history(past)]);
    await start.promise;
    await Promise.all([box.close(),box.close()]);
    expect((await job)[0].status).toBe("rejected");
    await expect(box.calc(args)).rejects.toThrow(/关闭/);
  } finally { response.resolve({status:200,body:"{}"}); await box.close() }
});

test("包装过的非有限数也不能静默变成 null", async () => {
  const box = await run("return {calc(){return [new Number(NaN)]}}");
  try { await expect(box.calc(args)).rejects.toThrow(/NaN/) }
  finally { await box.close() }
});
