import {openKernel} from "../../../src/kernel"
import {openNet} from "../../../src/net"
import {desk} from "../../../src/app/desk"

if(process.env.GW_LIVE==="1"&&process.env.GW_HOME?.startsWith("/tmp/gw-deskpack-")){
  // 旧客户会跟随这个测试内核，不能在测试中替换掉假批准。
  const build="9999999999999-desktop",net=openNet()
  const k=openKernel({build,argv:[process.argv[2]!],net,approve:async a=>{
    if(a.module!=="okx")return "no"
    await Bun.sleep(2200)
    setTimeout(()=>net.close(),29000).unref()
    return "yes"
  }})
  process.once("SIGTERM",()=>void k.close())
  const timer=setInterval(()=>{
    const first=k.store.versions("okx")[0]
    if(first&&!k.store.active("okx")){console.log(first.checks);clearInterval(timer)}
    if(!first||!k.store.active("okx"))return
    const state=k.modules.hub.list().find(f=>f.feed.module==="okx")?.state
    if(state?.is!=="live"||!state.last)return
    console.log("收到了行情",state.last)
    // 用检查过的原版再存一版，退回时不用再向交易所跑一次检查。
    setTimeout(()=>net.close(),3500).unref()
    k.store.activate("okx",k.store.saveVersion(first))
    clearInterval(timer)
  },250)
  await desk(build)
  clearInterval(timer)
  await k.close()
}
