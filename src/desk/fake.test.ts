import { expect, test } from "bun:test";
import { fakeDesk } from "./fake";

test("隐藏和放回不杀进程，重复操作和退订不通知", async () => {
  const desk = fakeDesk();
  const changes: boolean[] = [];
  const stop = desk.watch((_, here) => changes.push(here));
  const id = await desk.open({ argv: ["/bin/sleep", "30"], label: "图" });
  try {
    desk.place(id, false);
    desk.place(id, false);
    desk.place(id, true);
    expect(changes).toEqual([true, false, true]);
    stop();
  } finally { await desk.close(id); }
  expect(changes).toHaveLength(3);
});

test("子进程拿到自己的位置，被杀后通知离开", async () => {
  const desk = fakeDesk();
  const gone = Promise.withResolvers<string>();
  desk.watch((id, here) => { if (!here) gone.resolve(id); });
  const id = await desk.open({ argv: [process.execPath, "-e",
    'if (process.env.GW_FAKE_BLOCK) process.kill(process.pid, "SIGKILL")'], label: "图" });
  expect(desk.here({ GW_FAKE_BLOCK: id })).toBe(id);
  expect(await gone.promise).toBe(id);
});

test("接法声明转交给会话的位置变量", () => {
  expect(fakeDesk().env).toEqual(["GW_FAKE_BLOCK"]);
});

test("后台仍在，接法重连重报后台", async()=>{
  const desk=fakeDesk();
  const id=await desk.open({argv:["/bin/sleep","30"],label:"图"});
  const changes:boolean[][]=[];
  try {
    desk.place(id,true,false);
    const stop=desk.watch((_,here,visible)=>changes.push([here,visible]),async()=>new Map([[id,true]]));
    await Bun.sleep(5);
    desk.place(id,false);
    desk.place(id,true);
    stop();
    expect(changes).toEqual([[true,false],[false,false],[true,true]]);
  } finally {await desk.close(id);}
});
