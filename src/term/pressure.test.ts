import { test, expect } from "bun:test";
import { inflateSync } from "node:zlib";

for (const mode of ["阻塞", "非阻塞"]) test(mode + "伪终端暂停读取，写完首帧后只发最新帧，控制序列完整", async () => {
  const code = `
    import {openTerm} from ${JSON.stringify(import.meta.dir + "/index.ts")};
    import {randomBytes} from "node:crypto";
    const term = await openTerm({env:{SSH_TTY:"test"}});
    const frames = [term.picture(randomBytes(128*128*4),128,128)];
    for(let i=1;i<=50;i++) frames.push(term.picture(new Uint8Array(4).fill(i),1,1));
    term.title("完成");
    const start = process.cpuUsage();
    await Bun.sleep(200);
    const cpu = process.cpuUsage(start);
    console.error("响应", cpu.user + cpu.system);
    await Promise.all(frames);
    term.close();
  `;
  // 主端不读，独立的 stderr 仍能观察事件循环是否卡住。
  const p = Bun.spawn(["python3", "-c", `
import os,pty,subprocess,sys,select,time
master,slave=pty.openpty()
child=subprocess.Popen(sys.argv[1:],stdin=slave,stdout=slave,stderr=subprocess.PIPE)
select.select([master],[],[],1)
os.set_blocking(slave,${mode === "阻塞" ? "True" : "False"})
os.close(slave)
try:
 if not select.select([child.stderr],[],[],2)[0]: raise Exception("事件循环卡住")
 print(child.stderr.readline().decode(),file=sys.stderr)
 until=time.monotonic()+2
 while time.monotonic()<until:
  if not select.select([master],[],[],0.1)[0]:
   if child.poll() is not None: break
   continue
  try: data=os.read(master,65536)
  except OSError: break
  if not data: break
  sys.stdout.buffer.write(data)
 sys.exit(child.wait(timeout=0.5))
finally:
 child.kill()
 child.wait()
 print(child.stderr.read().decode(),file=sys.stderr)
 os.close(master)
`, process.execPath, "-e", code], { stdout:"pipe", stderr:"pipe" });
  const [status, out, err] = await Promise.all([p.exited,p.stdout.text(),p.stderr.text()]);
  expect(status, err).toBe(0);
  expect(err).toContain("响应");
  expect(Number(err.trim().split(" ")[1])).toBeLessThan(100000);
  const frames = out.split("\x1b[?2026h").slice(1);
  expect(frames).toHaveLength(2);
  const pixels = frames.map(frame => inflateSync(Buffer.from([...frame.matchAll(/m=[01];([^\x1b]+)\x1b\\/g)].map(m=>m[1]).join(""),"base64")));
  expect(pixels[0]?.length).toBe(128*128*4);
  expect([...pixels[1]!]).toEqual([50,50,50,50]);
  expect(out).toContain("\x1b]2;完成\x1b\\");
  expect(out).toEndWith("\x1b[?1049l");
});
