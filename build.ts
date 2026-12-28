import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";

// 测试在本进程注入批准。发布入口只允许调用 runKernel。
for (const path of new Bun.Glob("src/app/**/*.ts").scanSync({cwd:import.meta.dir})) {
  if (/\.(test|live)\.ts$/.test(path)) continue;
  const text=await Bun.file(join(import.meta.dir,path)).text();
  if (/\b(approve|openKernel)\b/.test(text))
    throw Error(path+" 请通过 runKernel 启动，批准只交给系统认证");
}

const tmp=mkdtempSync("/tmp/gw-build-");
try {
  // 沙箱和应用有各自的入口，沙箱启动时不能初始化终端或画图库。
  const entry=join(tmp,"gw.ts");
  const source=(path:string)=>JSON.stringify(join(import.meta.dir,"src",path));
  writeFileSync(entry,`if(process.argv[2]==="module"&&process.argv.length===3) await import(${source("box/host.ts")});
    else await import(${source("app/main.ts")});`);
  const result=Bun.spawnSync([process.execPath,"build",entry,"--compile","--outfile","dist/gw",
    "--no-compile-autoload-bunfig","--no-compile-autoload-dotenv",
    "--define","process.env.GW_BUILD="+JSON.stringify(Date.now()+"-"+crypto.randomUUID())],
    {cwd:import.meta.dir,stdio:["ignore","inherit","inherit"]});
  if(!result.success)throw Error("请检查打包入口和本机依赖");
} finally {rmSync(tmp,{recursive:true,force:true})}
