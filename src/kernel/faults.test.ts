import { afterEach, expect, test } from "bun:test";
import { bars, book, cleanup, code, end, manifest, sink, start, until } from "./hub.fixture";
import { openModules } from "./modules";
import { openNet } from "../net";

afterEach(cleanup);

test("同线只重订静默的盘口，恢复前不报实时", async () => {
  const {hub, fake, step} = start(true);
  const a = sink(), b = sink();
  hub.use("图", bars, end, a);
  hub.use("盘口", book, end, b);
  await until(() => a.rows.length === 1 && b.rows.length === 1);
  fake.silent();
  step(15001);
  fake.send('["candles","A",6015001,"1m",[6000000,100,110,90,105,4],false]');
  await until(() => b.states.at(-1)?.is === "down" && a.rows.length === 2);
  expect(b.states.at(-1)?.last).toBe(end);
  expect(a.states.some(s => s.is === "down")).toBeFalse();
  fake.silent(false);
  step(15001);
  await until(() => b.rows.length === 2 && b.states.at(-1)?.is === "live");
  expect(fake.opens).toBe(1);
});

test("盘快满时暂停后台盘口和成交，保留设置，其他行情继续，腾出空间后恢复", async () => {
  const {hub, fake, step, store} = start(true);
  const trades = { module:"fake", output:"trades", params:{symbol:"C"} };
  let bytes = 3 * 1024 ** 3;
  store.free = () => bytes;
  for (const f of [bars,book,trades]) hub.always(f,true);
  await until(() => fake.symbols.length === 3);
  bytes = 100;
  step(30000);
  await until(() => fake.symbols.length === 1);
  expect(fake.symbols).toEqual(["A"]);
  expect(store.kept()).toHaveLength(3);
  expect(hub.list().filter(x => x.state.why?.includes("磁盘"))).toHaveLength(2);
  const a = sink();
  hub.use("图",bars,end,a);
  fake.tick();
  await until(() => a.rows.at(-1)?.known === end + 30000);
  hub.always(trades,false);
  bytes = 3 * 1024 ** 3;
  step(30000);
  await until(() => fake.symbols.includes("B"));
  expect(fake.symbols).not.toContain("C");
  expect(hub.list().some(x => x.state.why?.includes("磁盘"))).toBeFalse();
});

test("零星坏行只记账，连续十条才提醒，正常一条重新计数", async () => {
  const {fake,store,step} = start(true);
  let time = end;
  const net = openNet({dial:()=>fake.origin});
  store.permit("fake","market.test");
  store.saveVersion({manifest,code:code.replace("let msg;",`if(text==="???")return [null];let msg;`),author:"test",checks:[]});
  store.activate("fake",1);
  const mods = openModules({store,net,now:()=>time,approve:async()=>"no"});
  try {
    const a=sink();
    mods.hub.use("图",bars,end,a);
    await until(()=>a.rows.length===1);
    const bad=()=>{for(let i=0;i<9;i++)fake.garbage()};
    bad();
    time++; step(1); fake.tick();
    await until(()=>a.rows.length===2);
    bad();
    await Bun.sleep(60);
    expect(mods.list()[0]?.errors).toEqual([]);
    fake.garbage();
    await until(()=>!!mods.list()[0]?.errors.length);
    expect(mods.list()[0]?.errors[0]).toContain("连续");
    time+=60000;
    await until(()=>store.events().some(x=>x.action.includes("19 条")));
    expect(mods.list()[0]?.errors).toHaveLength(1);
  } finally { await mods.close(); net.close(); }
});

test("轮询连续拿到空批不冒充实时，下次有新数据自动恢复",async()=>{
  const {install,hub,step}=start(true);
  const spec=structuredClone(manifest);
  spec.gives.candles!.live={every:60000};
  install(spec,code.replace("const end =", "if(now===6060000)return [];const end ="));
  const a=sink();
  hub.use("图",bars,end-60000,a);
  await until(()=>a.rows.length>0);
  step(60000);
  await until(()=>a.states.at(-1)?.is==="down");
  expect(a.states.at(-1)?.why).toContain("停更");
  step(60000);
  await until(()=>a.states.at(-1)?.is==="live" && a.rows.at(-1)?.at===end+60000);
});

test("内核重开先恢复一直收，原来有人看的那份要等图回来",async()=>{
  const {fake,store}=start(true);
  const net=openNet({dial:()=>fake.origin});
  store.permit("fake","market.test");
  store.saveVersion({manifest,code,author:"test",checks:[]});
  store.activate("fake",1);
  const options={store,net,now:()=>end,approve:async()=>"no" as const};
  let mods=openModules(options);
  try {
    mods.hub.always(book,true);
    mods.hub.use("图",bars,end,sink());
    await until(()=>fake.symbols.length===2);
    await mods.close();
    await until(()=>fake.connected===0);
    mods=openModules(options);
    await until(()=>fake.symbols.includes("B"));
    expect(fake.symbols).toEqual(["B"]);
    expect(mods.hub.list().map(x=>x.always)).toEqual([true]);
    mods.hub.use("图",bars,end,sink());
    await until(()=>fake.symbols.length===2);
  } finally {await mods.close();net.close();}
});

test("启动就缺空间，暂停后台存盘，正在看的盘口仍能更新",async()=>{
  const {hub, fake, step, store}=start(true);
  store.free=()=>1;
  hub.always(book,true);
  expect(hub.list()[0]?.state.why).toContain("磁盘");
  expect(fake.opens).toBe(0);
  const view=sink();
  hub.use("盘口",book,end,view);
  await until(()=>view.rows.length===1);
  step(1000);
  fake.tick();
  await until(()=>view.rows.at(-1)?.at===end+1000);
  expect(store.read(book,[end,end+2000])).toEqual([]);
  expect(hub.list()[0]?.state.why).toContain("腾出空间");
});
