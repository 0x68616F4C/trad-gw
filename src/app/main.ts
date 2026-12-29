import { rexDesk } from "../desk";

const role = process.argv[2];
const build = process.env.GW_BUILD || "dev";

const args=process.argv.slice(3);
const help=`用法
  gw                打开开始页，按 S 进设置，Q 退出
  gw link           连接桌面端
  gw backup [文件]  在线备份，默认写到当前目录
  gw restore 文件   恢复到空的数据目录
  gw block 编号     打开一块已有的图
  gw mcp [--read]   供 AI 连接，--read 只读
  gw kernel | desk | module   内部命令
数据目录默认是 ~/.gateway，可用 GW_HOME 指定。`;
if((role==="--help"||role==="-h")&&!args.length){
  console.log(help);
  process.exit(0);
}
if(role!==undefined && !(
  (["kernel","desk","link"].includes(role)&&!args.length) ||
  (role==="mcp"&&(!args.length||args.length===1&&args[0]==="--read")) ||
  (role==="block"&&args.length===1&&/^[1-9]\d*$/.test(args[0]!)&&Number.isSafeInteger(Number(args[0]))) ||
  (["backup","restore"].includes(role)&&(!args.length&&role==="backup"||args.length===1&&args[0]&&!args[0].startsWith("-")))
)){
  console.error("命令或参数不对，请按下面的用法重试。\n"+help);
  process.exit(2);
}
if(role==="backup"||role==="restore"){
  const {copyStore,CopyError}=await import("../store");
  const {gatewayHome}=await import("../door");
  const {resolve}=await import("node:path");
  try{
    const file=resolve(args[0]??"gw-"+new Date().toISOString().replaceAll(":","-")+".db");
    console.log(role==="backup"?"已备份到":"已恢复到",copyStore(gatewayHome(),file,role==="restore"));
  }catch(e){
    if(e instanceof CopyError)console.error(e.message);
    else if(e instanceof Error && ("syscall" in e || "errno" in e || e.name==="SQLiteError"))
      console.error(role==="backup"?"备份失败，请检查数据目录和目标写权限":"恢复失败，请检查备份文件和空目录");
    else throw e;
    process.exit(1);
  }
}

if (role === "link") {
  await (await import("./link")).link(build);
  process.exit(0);
}

if (role === "kernel") {
  const { kernel } = await import("./desk");
  await kernel(build);
  process.exit(0);
}

if (role === "mcp") {
  const { mcp } = await import("../agent");
  await mcp(process.argv.slice(3), build, rexDesk("").here(process.env) ?? undefined);
}

try {
  if (role === "block") {
    const id=args[0]!;
    // 系统字体按需解析，避免首帧前遍历用户安装的全部字体。
    process.env.DISABLE_SYSTEM_FONTS_LOAD = "1";
    const { block } = await import("./block");
    const { openTerm } = await import("../term");
    await block(id, build, await openTerm(), rexDesk("").here(process.env) ?? undefined);
  }
  if (role==="desk") await (await import("./desk")).desk(build);

  if (!role) {
    const {connect}=await import("../door");
    const ui=rexDesk("");
    const where=ui.here(process.env)??undefined;
    const c=await connect({as:"start",build,where});
    try {
      const {openTerm}=await import("../term");
      const {start}=await import("./start");
      const term=await openTerm();
      try {await start(c,term,{env:ui.env,recovery:ui.recovery})} finally {term.close()}
    } finally {c.close()}
  }
} catch(e) {
  if(!(e instanceof Error)||!/^(找不到块 |已有界面连接|未连上内核|3 秒内未连上内核|输入已断开)/.test(e.message))throw e;
  const {human}=await import("./page");
  console.error(human(e));
  process.exit(1);
}
