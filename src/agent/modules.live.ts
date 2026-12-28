import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { gatewayArgv } from "../door";
import { openKernel } from "../kernel";
import { openNet, type Net } from "../net";
import { launch, type AI } from "./launch";

const hosts = ["www.okx.com", "ws.okx.com"];
const prompt = (ai: AI) => `只用 gateway 工具，不读文件，不用其他工具。先 find，再分别 guide 取 calc 和 source 写法。
用 write 先交 rsi 模块，输入 candle@1，按收盘价算 Wilder RSI(14)，给 value@1。再交 okx 模块，给 candles，OKX 现货 BTC-USDT 的 1h、4h、1d UTC K 线，过去和实时都要，try 用 1h。
已批准 www.okx.com 的公开 K 线 GET 和 ws.okx.com 的公开业务长连接，只用 443 端口，只订阅 K 线。不能登录或交易。
${ai === "codex" ? "同一会话限五分钟，每个模块最多交五版。没过就按检查结果修正再交，已上线就停。一个卡住也要试另一个。保持原模块名，不要另起会话。" : "每个模块只交一版，失败也继续另一个，不要补交。"}只汇报各自结果。`;

function market() {
  let net = openNet();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let http = 0, socket = 0;
  function begin() {
    // 模型生成代码期间没有联网，首次实际取行情才开始计时。
    timer ??= setTimeout(() => net.close(), 29000);
  }
  const guarded: Net = {
    async http(gate, ask) {
      const u = new URL(ask.url);
      if (u.origin !== "https://www.okx.com" || !/^\/api\/v5\/market\/(history-)?candles$/.test(u.pathname)
          || (ask.method ?? "GET") !== "GET" || ask.body || u.username || u.password)
        throw Error("测试只允许公开 K 线 GET");
      begin();
      http++;
      return net.http(gate, {url: ask.url});
    },
    join(gate, say, on) {
      if (new URL(say.url).href !== "wss://ws.okx.com/ws/v5/business" ||
          !say.join || JSON.parse(say.join)?.op !== "subscribe" ||
          (say.leave && JSON.parse(say.leave)?.op !== "unsubscribe") || (say.ping && say.ping !== "ping"))
        throw Error("测试只允许在公开业务频道订阅 K 线");
      begin();
      socket++;
      return net.join(gate, say, on);
    },
    close() { clearTimeout(timer); net.close() },
  };
  function reset() {
    guarded.close();
    timer = undefined;
    net = openNet();
  }
  return { guarded, reset, count: () => ({http,socket}) };
}

async function exercise(ai: AI) {
  const home = mkdtempSync("/tmp/gw-modules-");
  const {guarded, reset, count} = market();
  const kernel = openKernel({home, build:"dev", net:guarded,
    approve:async q => q.module==="okx" && q.hosts.every(h=>hosts.includes(h)) ? "yes" : "no"});
  try {
    const permit = await kernel.modules.propose("test", {name:"okx", title:"OKX", hosts, why:"公开 K 线"});
    expect(permit.ok).toBeTrue();
    const start = Date.now();
    const max = ai === "codex" ? 5 : 1;
    const submit = kernel.modules.submit;
    // 限制在临时内核生效，模型重连也不能多交。
    kernel.modules.submit = async (who, request) => {
      const {name} = request;
      if (name !== "okx" && name !== "rsi") throw Error("请只交 okx 或 rsi");
      if (kernel.store.active(name)) throw Error("已上线，请停止提交");
      if (kernel.store.versions(name).length >= max) throw Error("已达版数上限，请停止提交");
      const at = Date.now();
      console.log(name, "提交", at - start, "ms");
      const result = await submit(who, request);
      console.log(name, result.n, "检查耗时", Date.now() - at, "ms", result.live,
        result.checks.filter(c => c.ok === false));
      if (name === "okx" && !result.live) reset();
      return result;
    };
    const args = launch(ai, prompt(ai), {exec:gatewayArgv()});
    const flags = ai==="claude" ? ["-p","--max-budget-usd","1","--no-session-persistence","--verbose","--output-format","stream-json"]
      : ["exec","--ephemeral","--skip-git-repo-check","--json","--effort","low"];
    const p = Bun.spawn([ai,...flags,...args.slice(1)], {cwd:home, stdin:"ignore",stdout:"pipe",stderr:"ignore",
      env:{...process.env,GW_HOME:home,GW_BUILD:"dev"},timeout:ai === "codex" ? 300000 : 180000, killSignal:"SIGKILL"});
    const [code, stdout] = await Promise.all([p.exited,p.stdout.text()]);
    console.log(ai, code, Date.now()-start, count());
    for(const line of stdout.trim().split("\n")) {
      if(!line.startsWith("{")) continue;
      const x = JSON.parse(line);
      if(x.type==="result") console.log(x.subtype,x.total_cost_usd);
      if(x.type==="turn.completed") console.log(x.usage);
      if(x.type==="assistant") for(const c of x.message.content)
        if(c.type==="tool_use") console.log(c.name,c.input?.topic ?? c.input?.name ?? "");
      if(x.type==="item.completed" && x.item?.type==="mcp_tool_call")
        console.log(x.item.tool,x.item.arguments?.topic ?? x.item.arguments?.name ?? "");
    }
    for(const name of ["rsi","okx"]) {
      const versions=kernel.store.versions(name);
      console.log(name,versions.length,"次");
      for(const v of versions) console.log(v.at-start,"ms",v.checks);
    }
    for (const name of ["rsi","okx"]) {
      const n = kernel.store.versions(name).length;
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThanOrEqual(max);
      expect(kernel.store.active(name)).toBe(n);
    }
    expect(code).toBe(0);
    expect(count().http).toBeGreaterThan(0);
    expect(count().socket).toBeGreaterThan(0);
  } finally {
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
}
for(const ai of ["claude","codex"] as const)
  test.skipIf(process.env.GW_LIVE!=="1")(ai+" 提交 RSI 和公开 K 线",()=>exercise(ai),310000);
