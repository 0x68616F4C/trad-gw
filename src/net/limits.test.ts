import { test, expect, jest } from "bun:test";
import { openNet } from "./index";
import { openFake } from "../../test/fake";

const host="market.test";
const gate=()=>({module:"test",allowed:new Set([host]),goes:{http:[host+"/*"],socket:[host]}});
const url="https://market.test/";

test("已连接时收回许可，下一条行情也不能交给模块",async()=>{
  const fake=openFake(),net=openNet({dial:()=>fake.origin}),g=gate();
  fake.silent();
  const ready=Promise.withResolvers<void>(),event=Promise.withResolvers<string>();
  try {
    net.join(g,{url:"wss://market.test/feed"},{
      up(){ready.resolve()},text(){event.resolve("收到")},down(_,why){event.resolve(why)}
    });
    await ready.promise;
    g.allowed.clear();
    fake.send("test");
    expect(await event.promise).toContain("批准");
  } finally {net.close();fake.close()}
});

test("请求头总量在拨号前受限",async()=>{
  let hits=0;
  const server=Bun.serve({hostname:"127.0.0.1",port:0,fetch:()=>new Response("ok")});
  const net=openNet({dial:()=>{hits++;return server.url.origin}});
  try {
    const headers=Object.fromEntries(Array.from({length:32},(_,i)=>["x-"+i,"a".repeat(4096)]));
    await net.http(gate(),{url,headers}).catch(()=>{});
    expect(hits).toBe(0);
  } finally {net.close();server.stop(true)}
});

test("压缩过的正文边解边数，炸弹、坏压缩、别的压缩和超大的头都拒绝",async()=>{
  const gz={headers:{"Content-Encoding":"gzip"}};
  const bomb=Bun.gzipSync(Buffer.alloc(200e6));
  const server=Bun.serve({hostname:"127.0.0.1",port:0,fetch(req){
    switch(new URL(req.url).pathname){
      case "/good":return new Response(Bun.gzipSync("行情".repeat(300000)),gz);
      case "/bomb":return new Response(bomb,gz);
      case "/broken":return new Response(bomb.slice(0,5000),gz);
      case "/other":return new Response("x",{headers:{"Content-Encoding":"br"}});
      case "/head":return new Response("ok",{headers:{"x-long":"a".repeat(70000)}});
      default:return new Response(Buffer.alloc(10000001));
    }
  }});
  const net=openNet({dial:()=>server.url.origin});
  try {
    expect((await net.http(gate(),{url:url+"good"})).body).toBe("行情".repeat(300000));
    Bun.gc(true);
    const before=process.memoryUsage().rss;
    for(const path of ["body","head","bomb","broken","other"])
      expect(await net.http(gate(),{url:url+path}).then(()=>"通过",()=>"拒绝"),path).toBe("拒绝");
    expect(process.memoryUsage().rss-before).toBeLessThan(100e6);
  } finally {net.close();server.stop(true)}
});

test("长连接在拨号前拒绝过大的网址、订阅、退订和心跳",()=>{
  const fake=openFake(),net=openNet({dial:()=>fake.origin});
  const on={up(){},down(){},text(){}};
  try {
    const url="wss://market.test/";
    for(const key of ["url","join","leave","ping"])
      expect(()=>net.join(gate(),{url,[key]:url+"a".repeat(4*1024**2)},on)).toThrow();
  } finally {net.close();fake.close()}
});

test("HTTP 在途收回许可，正文不能再交给模块",async()=>{
  const g=gate();
  const server=Bun.serve({hostname:"127.0.0.1",port:0,fetch(){
    g.allowed.clear();
    return new Response("data");
  }});
  const net=openNet({dial:()=>server.url.origin});
  try {await expect(net.http(g,{url})).rejects.toThrow("批准")}
  finally {net.close();server.stop(true)}
});

test("收到第一小段后仍有总时限",async()=>{
  const began=Promise.withResolvers<void>();
  const server=Bun.serve({hostname:"127.0.0.1",port:0,fetch(){
    return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array([65]));began.resolve()}}));
  }});
  const net=openNet({dial:()=>server.url.origin});
  jest.useFakeTimers();
  try {
    const reply=net.http(gate(),{url});
    await began.promise;
    await new Promise(resolve=>setImmediate(resolve));
    jest.advanceTimersByTime(20000);
    await expect(reply).rejects.toThrow("20 秒");
  } finally {jest.useRealTimers();net.close();server.stop(true)}
});
