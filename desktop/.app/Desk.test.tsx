import {expect,open,test} from "nsh/test"

const key="label:启用 OKX"
async function desk(scene:string){
  const a=await open("../test/Fixture.tsx",{platform:"macos",width:860,height:600,storage:{scene},clock:{}})
  const tick=(ms:number)=>a.clock!.runFor(ms)
  const checked=()=>a.accessibility(key)?.checked
  await tick(60)
  return {a,tick,checked}
}
test("慢回复时保留最后一次点击",async()=>{
  const {a,tick,checked}=await desk("slow")
  await a.press(key)
  expect(checked()).toBe("false")
  await a.press(key)
  await tick(200)
  expect(checked()).toBe("true")
  await tick(2300)
  expect(checked()).toBe("true")
})
test("旧快照和重复回答不覆盖选择",async()=>{
  const {a,tick,checked}=await desk("race")
  await tick(2000)
  await a.press(key)
  for(const ms of [20,300,600,2300]){
    await tick(ms)
    expect(checked()).toBe("false")
  }
})
test("失败说明原因并恢复",async()=>{
  const {a,tick,checked}=await desk("fail")
  await a.press(key)
  expect(checked()).toBe("false")
  await tick(300)
  expect(checked()).toBe("true")
  expect(a.texts()).toContain("这份行情还在使用，无法停用")
})
for(const scene of ["kill","broken","null","timeout"])test("断线后重连 "+scene,async()=>{
  const {a,tick,checked}=await desk(scene)
  await tick(scene==="timeout"?12100:200)
  expect(a.texts()).toContain("连不上，正在重连")
  if(scene==="kill")expect(a.enabled(key)).toBe(false)
  await tick(1700)
  expect(checked()).toBe("true")
})
test("两秒一次，隐藏后暂停",async()=>{
  const {a,tick}=await desk("poll")
  await tick(2050)
  expect(a.texts()).toContain("查询 2 次")
  await a.setLifecycle("background")
  await tick(6200)
  expect(a.texts()).toContain("查询 2 次")
  await a.setLifecycle("active")
  await tick(20)
  expect(a.texts()).toContain("查询 3 次")
})
test("没有批准时保留表单，允许重新提交",async()=>{
  const {a,tick}=await desk("denied")
  await a.press("添加行情")
  await a.press("role:button[发给 AI]")
  await tick(250)
  expect(a.texts()).toContain("没有批准，什么都没改")
  expect(a.enabled("role:button[发给 AI]")).toBe(true)
})
test("没装 AI 时能添加自带行情",async()=>{
  const {a}=await desk("missing")
  await a.press("添加行情")
  expect(a.accessibility("label:谁来写")?.value).toBe("用自带的 OKX")
  await a.press("role:button[添加]")
  expect(a.texts()).toContain("已摆到 Rex")
})
test("先确认受影响的图，收回后停用",async()=>{
  const {a,checked}=await desk("normal")
  await a.press("label:OKX 详情")
  await a.press("label:收回 www.okx.com")
  expect(a.texts().join("")).toContain("BTC-USDT")
  await a.press("确认收回")
  expect(a.texts()).toContain("没有允许的网站")
  await a.press("返回行情")
  expect(checked()).toBe("false")
})
test("关窗口时结束子进程",async()=>{
  const {a,tick}=await desk("close")
  await a.window("main").pressClose()
  await tick(100)
  expect(a.storage().closed).toBe("yes")
})
