import { rexDesk } from "../desk";

const role = process.argv[2];
const build = process.env.GW_BUILD || "dev";

if (role === "kernel") {
  const { runKernel } = await import("../kernel");
  await runKernel(build);
  process.exit(0);
}

if (role === "mcp") {
  const { mcp } = await import("../agent");
  await mcp(process.argv.slice(3), build, rexDesk("").here(process.env) ?? undefined);
}

if (role === "block") {
  const id = process.argv[3];
  if (!id || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) || process.argv.length !== 4)
    throw Error("请用 gw block 加块编号，例如 gw block 1");
  // 系统字体按需解析，避免首帧前遍历用户安装的全部字体。
  process.env.DISABLE_SYSTEM_FONTS_LOAD = "1";
  const { block } = await import("./block");
  const { openTerm } = await import("../term");
  await block(id, build, await openTerm(), rexDesk("").here(process.env) ?? undefined);
}
