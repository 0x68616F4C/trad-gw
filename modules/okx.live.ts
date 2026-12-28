import { test, expect } from "bun:test";
import { mkdtempDisposableSync } from "node:fs";
import { openKernel } from "../src/kernel/index";

test.skipIf(process.env.GW_LIVE !== "1")("五份模块通过沙箱、真实提交和公开行情检查", async () => {
  const old = process.env.GW_HOME;
  using temp = mkdtempDisposableSync("/tmp/gw-okx-");
  const home = process.env.GW_HOME = temp.path;
  try {
    const kernel = openKernel({build:"okx-test",home,approve:async () => "yes"});
    const {modules} = kernel;
    const timer = setTimeout(()=>void kernel.close(), 29000);
    try {
      for (const name of ["ma","ema","annual","boll","okx"]) {
        const dir = import.meta.dir+"/"+name;
        const manifest = await Bun.file(dir+"/manifest.json").json();
        const code = await Bun.file(dir+"/module.js").text();
        if (name === "okx") {
          const approval = await modules.propose("test", {
            name,title:manifest.title,hosts:["www.okx.com","ws.okx.com"],why:"只读公开行情"
          });
          expect(approval.ok).toBe(true);
        }
        const start = performance.now();
        const report = await modules.submit("test",{name,manifest,code});
        console.log(name,Math.round(performance.now()-start),"ms",report.checks.map(x=>[x.what,x.ok,x.say]));
        expect(report.live).toBe(true);
      }
    } finally {
      clearTimeout(timer);
      await kernel.close();
    }
  } finally {
    if (old === undefined) delete process.env.GW_HOME;
    else process.env.GW_HOME = old;
  }
},30000);
