import { rexDesk } from "../desk";
import { connect, gatewayArgv, gatewayHome } from "../door";

export function retryDelay(last:number, uptime:number) {
  return uptime>=10_000 ? 250 : Math.min(30_000, last*2 || 250);
}

export async function kernel(build:string) {
  const {runKernel}=await import("../kernel");
  let closing=false, delay=0, child:Bun.Subprocess|undefined, retry:Timer|undefined;
  async function spawn() {
    const began=performance.now();
    try {
      child=Bun.spawn([...gatewayArgv(),"desk"],{stdio:["ignore","ignore","ignore"]});
      await child.exited;
    } catch(e) {
      console.error("请检查接法程序能否启动",e);
    }
    if(closing)return;
    delay=retryDelay(delay,performance.now()-began);
    retry=setTimeout(spawn,delay);
  }
  try {await runKernel(build,spawn)}
  finally {
    closing=true;
    clearTimeout(retry);
    child?.kill();
    await child?.exited;
  }
}

export async function desk(build:string) {
  const ui=rexDesk();
  const client=await connect({as:"desk",build},{desk:{
    ...ui,
    open:o=>ui.open({...o,env:process.env.GW_HOME?{GW_HOME:gatewayHome()}:undefined}),
  }});
  process.once("SIGTERM",client.close);
  await client.gone;
}
