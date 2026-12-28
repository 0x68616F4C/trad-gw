import { strict as assert } from "node:assert";
import { rexDesk } from "./rex";

async function cli(...args: string[]) {
  const p = Bun.spawn(["rex", "--autostart=false", ...args], { stdout: "pipe", stderr: "inherit" });
  const data = await p.stdout.text();
  assert.equal(await p.exited, 0);
  return data;
}

async function live() {
  const argv = ["/bin/sleep", "60"];
  const created = JSON.parse(await cli("new", "gw-desk-test", "--json", "--shell=none", "--", ...argv));
  const sid = created.session_id;
  assert.match(sid, /^session:[0-9a-f-]{36}$/);
  let stop = () => {};
  try {
    const anchor = created.initial_windows[0].block_ids[0];
    const desk = rexDesk(anchor);
    const changes: [string, boolean, number][] = [];
    stop = desk.watch((id, here) => changes.push([id, here, performance.now()]));
    const view = async () => JSON.parse(await cli("session", "inspect", sid, "--json"));
    const id = await desk.open({ argv, label: "测试", beside: anchor, side: "below" });
    const tab = await desk.open({ argv, label: "另一页" });
    const state = await view();
    assert.equal(state.windows.length, 2);
    assert.equal(state.active_window_id, created.initial_windows[0].window_id);
    assert.equal(state.windows[0].focused_block_id, anchor);
    await desk.badge(id, "blocked");
    await desk.badge(id, "none");
    await cli("move", "-s", sid, id, "right", tab);
    await desk.front(id);
    assert.equal((await view()).windows[1].focused_block_id, id);
    await Bun.sleep(100);
    assert.deepEqual(changes.map(([key, here]) => [key, here]), [[id, true], [tab, true]]);
    changes.length = 0;
    // 同一连接只撤销它自己的关闭。用两次调用前的标记作计时起点。
    const p = Bun.spawn(["rex", "--autostart=false", "do", "-s", sid, "-e", `
      print("close")
      rex.call("block.close",{session_id=rex.args.sid,block_id=rex.args.id,undoable_for_secs=10})
      rex.sleep(0.5)
      print("undo")
      local r=rex.call("client.undo_close",{})
      assert(r.block_id==rex.args.id and r.session_id==rex.args.sid)
    `, "sid=" + sid, "id=" + id], {stdout:"pipe", stderr:"inherit"});
    const times: number[] = [];
    for await (const bytes of p.stdout) {
      for (const line of new TextDecoder().decode(bytes).trim().split("\n"))
        if (line === "close" || line === "undo") times.push(performance.now());
    }
    assert.equal(await p.exited, 0);
    await Bun.sleep(200);
    assert.deepEqual(changes.map(([key, here]) => [key, here]), [[id, false], [id, true]]);
    assert.equal(times.length, 2);
    const delays = changes.map(([, , time], i) => time - times[i]!);
    assert(delays.every(n => n >= 0));
    console.log("关闭、撤销到通知的毫秒数", delays);
    await desk.close(id);
    await desk.open({ argv, beside: id, label: "回退" });
    assert.equal((await view()).windows.length, 3);
    await desk.close(anchor);
    await desk.open({ argv, beside: anchor, label: "启动格已关" });
    assert.equal((await view()).windows.length, 3);
  } finally {
    stop();
    await cli("kill", sid);
  }
}

if (process.env.GW_LIVE === "1") await live();
