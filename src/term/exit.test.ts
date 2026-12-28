import { expect, test } from "bun:test";

for (const mode of ["正常", "抛错", "SIGTERM", "SIGHUP", "SIGINT", "Ctrl-C"]) {
  test(mode + " 后恢复屏幕、鼠标、光标和图片", async () => {
    const code = `
      import {openTerm} from ${JSON.stringify(import.meta.dir + "/index.ts")};
      const term = await openTerm({env:{SSH_TTY:"test"}});
      await term.picture(new Uint8Array(4),1,1);
      console.log("READY");
      ${
      mode === "正常"
        ? "term.close()"
        : mode === "抛错"
        ? 'throw Error("测试异常")'
        : "setInterval(()=>{},1000)"
    }
    `;
    let out = "", sent = false;
    const child = Bun.spawn([process.execPath, "-e", code], {
      terminal: {
        cols: 80,
        rows: 24,
        data(pty, data) {
          out += Buffer.from(data).toString();
          if (out.includes("READY") && !sent) {
            sent = true;
            if (mode === "Ctrl-C") pty.write("\x03");
            if (mode === "SIGHUP" || mode === "SIGTERM" || mode === "SIGINT") child.kill(mode);
          }
        },
      },
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 1800);
    try {
      const status = await child.exited;
      await Bun.sleep(10);
      expect(out).toContain("READY");
      expect(status).toBe(mode === "正常" ? 0 : mode === "SIGTERM" ? 143 : mode === "SIGHUP" ? 129 : mode === "抛错" ? 1 : 130);
      const after = out.slice(out.indexOf("READY"));
      for (const s of ["a=d,d=I", "1003l", "1006l", "1016l", "2004l", "2031l", "25h", "1049l"]) {
        expect(after).toContain(s);
      }
    } finally {
      clearTimeout(timer);
      child.terminal?.close();
    }
  });
}
