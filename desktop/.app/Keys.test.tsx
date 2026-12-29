import {open,test,expect,type AccessibilityNode} from "nsh/test"

async function setup(scene="normal"){
  const a=await open("../test/Fixture.tsx",{storage:{scene},width:760,height:520,platform:"macos",reducedMotion:true})
  function names(node:AccessibilityNode){
    if(node.role)expect(!!node.name).toBe(true)
    for(const n of node.children)names(n)
  }
  async function keys(sequence:string){
    for(const k of sequence.split(" "))await a.keyboard.press(k)
    names(a.accessibility()!)
  }
  return {a,keys}
}
test("侧栏、备份、一直收",async()=>{
  const {a,keys}=await setup()
  await keys("tab down tab enter")
  expect(a.accessibility("label:保存到")?.role).toBe("textbox")
  await keys("tab tab enter")
  expect(a.texts().join("")).toContain("已备份到")
  await keys("tab space")
  expect(a.accessibility("label:一直收 OKX · K 线 · BTC-USDT · 1 小时")?.checked).toBe("true")
})
test("AI 默认选项和复制",async()=>{
  const {a,keys}=await setup()
  await keys("tab down down tab right")
  expect(a.accessibility("role:radio[Claude Code]")?.checked).toBe("true")
  await keys("tab enter")
  expect(a.texts()).toContain("已复制命令")
})
test("涨跌、启动和恢复",async()=>{
  const {a,keys}=await setup()
  await keys("tab down down down tab right tab space tab space")
  for(const [name,v] of [["红涨绿跌","true"],["开机启动","true"],["Rex 重启后恢复图","false"]])
    expect(a.accessibility("label:"+name)?.checked).toBe(v)
})
test("选择币种、提交、取消等待",async()=>{
  const {a,keys}=await setup("approve")
  await keys("tab tab enter tab tab space down enter")
  expect(a.accessibility("label:币种")?.value).toBe("ETH")
  await keys("tab tab tab tab enter")
  expect(a.texts()).toContain("等你按指纹")
  await keys("escape")
  expect(a.shows("role:dialog[添加行情]")).toBe(false)
})
test("返回焦点、详情和确认",async()=>{
  const {a,keys}=await setup()
  await keys("tab tab enter escape tab enter")
  expect(a.texts()).toContain("允许的网站")
  await keys("tab tab tab enter")
  expect(a.texts().join("")).toContain("ETH-USDT")
  await keys("escape tab enter")
  expect(a.texts().join("")).toContain("计算结果")
  await keys("tab enter")
  expect(a.shows("label:退回第 2 版")).toBe(false)
})
