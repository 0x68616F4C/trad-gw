import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { rexDesk } from "./rex";

async function cli(...args: string[]) {
  const p = Bun.spawn(["rex", "--autostart=false", ...args], { stdout: "pipe", stderr: "inherit" });
  const data = await p.stdout.text();
  assert.equal(await p.exited, 0);
  return data;
}

export async function live(dir: string) {
  const argv = ["/bin/sleep", "60"];
  const names = ["gw-desk-test", "gw-desk-test2"];
  const { sessions } = JSON.parse(await cli("ls", "--json"));
  assert(!sessions?.some((s: { label: string }) => names.includes(s.label)), "测试会话已存在，请先核对");
  const restrict = (id: string) => writeFileSync(dir + "/allowed", id + "\n");
  const created = JSON.parse(await cli("new", "gw-desk-test", "--json", "--shell=none", "--", ...argv));
  const sid = created.session_id;
  assert.match(sid, /^session:[0-9a-f-]{36}$/);
  let second = "";
  let stop = () => {};
  try {
    restrict(sid);
    const anchor = created.initial_windows[0].block_ids[0];
    const desk = rexDesk(anchor);
    const changes: [string, boolean, number][] = [];
    const placed = new Set<string>([anchor]);
    stop = desk.watch((id, here) => {
      if (placed.has(id) === here) return;
      if (here) placed.add(id);
      else placed.delete(id);
      changes.push([id, here, performance.now()]);
    });
    await Bun.sleep(200);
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
    changes.length = 0;
    const other = JSON.parse(await cli("new", "gw-desk-test2", "--json", "--shell=none", "--", ...argv));
    second = other.session_id;
    const b = other.initial_windows[0].block_ids[0];
    await Bun.sleep(180);
    assert(changes.some(([key, here]) => key === b && here));
    const split = await desk.open({argv, beside: b, label: "第二会话"});
    await desk.front(split);
    await Bun.sleep(100);
    await desk.badge(anchor, "blocked");
    await desk.badge(anchor, "none");
    await Bun.sleep(150);
    restrict(second);
    const recent = await desk.open({argv, label: "最近会话"});
    const otherView = JSON.parse(await cli("session", "inspect", second, "--json"));
    assert.equal(otherView.windows[0].focused_block_id, split);
    assert.equal(otherView.windows[1].focused_block_id, recent);
    await cli("window", "move", "-s", second, otherView.windows[1].window_id, "--to", sid);
    await Bun.sleep(200);
    assert.deepEqual(changes.filter(([key]) => key === recent).map(([,here]) => here), [true]);
    await desk.badge(recent, "blocked");
    await desk.badge(recent, "none");
    await desk.close(recent);
    await cli("kill", second);
    second = "";
    await Bun.sleep(300);
    for (const k of [b, split, recent])
      assert.deepEqual(changes.filter(([key]) => key === k).map(([,here]) => here), [true,false]);
    restrict(sid);
    await desk.close(id);
    await Bun.sleep(150);
    await desk.open({ argv, beside: id, label: "回退" });
    assert.equal((await view()).windows.length, 3);
    await desk.close(anchor);
    await desk.open({ argv, beside: anchor, label: "启动格已关" });
    assert.equal((await view()).windows.length, 3);
  } finally {
    stop();
    if (second) await cli("kill", second);
    await cli("kill", sid);
  }
}

if (process.env.GW_LIVE === "1") {
  const dir = mkdtempSync("/tmp/gw-desk-");
  try {
    // 无锚点开页只准落在本轮指定的测试会话。子进程启动时即限定命令搜索路径。
    writeFileSync(dir + "/rex", `#!/bin/sh
if [ "$2" = run ]; then
  read -r allowed < "${dir}/allowed" || exit 2
  [ "$3" = -s ] && [ "$4" = "$allowed" ] || exit 2
fi
exec "${Bun.which("rex")}" "$@"
`, {mode: 0o700});
    const child = Bun.spawn([process.execPath, "-e",
      `import { live } from ${JSON.stringify(import.meta.path)}; await live(${JSON.stringify(dir)})`], {
      env: { ...process.env, PATH: dir + ":" + process.env.PATH, GW_LIVE: "0" },
      stdout: "inherit", stderr: "inherit",
    });
    assert.equal(await child.exited, 0);
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
}
