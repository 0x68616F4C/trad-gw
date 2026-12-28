import { expect, test } from "bun:test";
import { args, run, past } from "./fixture.ts";

test("语法和执行错误报告源代码行号", async () => {
  await expect(run("return {\n a: !@\n}")).rejects.toThrow(/第 2 行/);
  const box = await run("return {\ncalc(){\nthrow Error('失败')\n}}");
  try { await expect(box.calc(args)).rejects.toThrow(/第 3 行.*失败/) }
  finally { await box.close() }
});

test("时间取自调用，随机数和非有限数报错，read 出错保留位置", async () => {
  const box = await run(`return {
    calc(){return [Date.now(),+new Date()]},
    live(){return Math.random()},
    read(t,m){return t==="bad"?[NaN]:[m.n=(m.n||0)+1,Date.now()]}
  }`);
  try {
    expect(await box.calc(args)).toEqual([123,123]);
    await expect(box.live(past)).rejects.toThrow(/随机/);
    const a = {line:"a",epoch:1,texts:["x","bad","x"],now:42};
    expect(await box.read(a)).toEqual([[1,42],{error:expect.stringMatching(/第 2 条.*NaN/)},[2,42]]);
    expect(await box.read({...a,texts:["x"]})).toEqual([[3,42]]);
  } finally { await box.close() }
});

test("HTTP 权限、传输、状态码、正文错误在模块里能区分", async () => {
  const code = `return { async history(a,gw){
    try { return await gw.json("https://test.invalid/") }
    catch(e){return e.message}
  }}`;
  for (const [expected,http] of [
    ["权限",undefined],
    ["断线",async()=>{throw Error("断线")}],
    ["404",async()=>({status:404,body:""})],
    ["不是 JSON",async()=>({status:200,body:"{"})],
  ] as const) {
    const box = await run(code,{http});
    try { expect(await box.history(past)).toContain(expected) }
    finally { await box.close() }
  }
});

test("翻页等待期间仍能处理实时消息，时间各自独立", async () => {
  const http = Promise.withResolvers<{status:number;body:string}>();
  const started = Promise.withResolvers<void>();
  const box = await run(`return {
    async history(a,gw){await gw.json("https://test.invalid");return Date.now()},
    read(){return [Date.now()]}
  }`, {http: () => {started.resolve(); return http.promise}});
  try {
    const result = box.history({...past,now:90});
    await started.promise;
    expect(await box.read({line:"a",epoch:1,texts:["a"],now:77})).toEqual([[77]]);
    http.resolve({status:200,body:"{}"});
    expect(await result).toBe(90);
  } finally { await box.close() }
});

test("forget 与 read 顺序执行，只清指定连接的记忆", async () => {
  const box = await run("return {read(t,m){return [m.n=(m.n||0)+1]}}");
  try {
    const read = (line: string) => box.read({ line, epoch: 1, texts: ["x"], now: 1 });
    await read("b");
    const first = read("a");
    const drop = box.forget("a");
    const next = read("a");
    expect(await first).toEqual([[1]]);
    expect(drop).toBeUndefined();
    expect(await next).toEqual([[1]]);
    expect(await read("b")).toEqual([[2]]);
  } finally {
    await box.close();
  }
});
