import {open,test,expect,type App} from "nsh/test"
const dir="/tmp/gw-orch/deskui-shots/"
let draws=true
async function capture(app:App,name:string){
  expect(app.texts().length>0).toBe(true)
  if(!draws)return
  try{await app.screenshot(dir+name+".png")}
  catch(e){
    if(!String(e).includes("a screenshot needs a real platform"))throw e
    draws=false
  }
}
for(const scene of ["normal","empty","missing","login","approve","write","check","denied","norex","offline","fail","done","builtin","down","exists","auth"]){
  test(scene,async()=>{
    const app=await open("./fixture.tsx",{width:860,height:600,platform:"macos",storage:{scene}})
    const press=async(s:string)=>{await app.press(s);if(draws)await app.wait(160)}
    const snap=async(name:string)=>{
      for(const mode of ["light","dark"] as const){
        await app.setColorScheme(mode)
        if(draws)await app.wait(120)
        await capture(app,name+"-"+mode)
      }
    }
    if(draws||scene==="offline")await app.wait(450)
    if(scene==="normal"){
      await snap("markets")
      await press("label:OKX 公开行情 详情")
      await snap("detail")
      await press("label:收回 www.okx.com")
      await snap("revoke")
      await press("取消")
      await press("label:退回第 2 版")
      await snap("rollback")
      await press("取消")
      for(const [tab,name] of [["数据","data"],["AI","ai"],["通用","general"],["行情","list"]]){
        await press("role:tab["+tab+"]")
        if(tab!=="行情")await snap(name)
      }

      await press("role:button[添加行情]")
      await snap("add")
      await press("label:周期")
      await snap("select")
    }else if(scene==="empty"||scene==="offline"){
      expect(app.texts().join("")).toContain(scene==="empty"?"添加交易所":"连不上")
      await snap(scene)
    }else if(scene==="missing"||scene==="login"){
      await press("role:tab[AI]")
      expect(app.texts().join("")).toContain(scene==="missing"?"没安装":"还没登录")
      await snap(scene)
      await press("role:tab[行情]")
      await press("role:button[添加行情]")
      await snap(scene+"-add")
    }else if(scene==="down"){
      await snap("down")
      await press("role:tab[数据]")
      await snap("down-data")
    }else if(scene==="exists"){
      await press("role:tab[数据]")
      await press("备份")
      await snap("exists")
    }else if(scene==="fail"){
      await press("label:启用 OKX 公开行情")
      await app.wait(200)
      await snap(scene)
    }else{
      await press("role:button[添加行情]")
      if(scene!=="norex")await press(scene==="builtin"?"role:button[添加]":"role:button[发给 AI]")
      if(draws||scene==="done"||scene==="builtin")await app.wait(420)
      await snap(scene)
    }
  },45000)
}
test("备份后在访达里显示",async()=>{
  const a=await open("./fixture.tsx",{width:860,height:600,platform:"macos"})
  await a.wait(200)
  await a.press("role:tab[数据]")
  await a.press("备份")
  await a.waitFor("在访达里显示")
  for(const mode of ["light","dark"] as const){
    await a.setColorScheme(mode)
    if(draws)await a.wait(150)
    await capture(a,"backup-"+mode)
  }
})
test("最小窗口和大字",async()=>{
 const a=await open("./fixture.tsx",{platform:"macos",width:760,height:520,fontScale:1.2,reducedMotion:true})
 const shot=async(name:string)=>{
   for(const mode of ["light","dark"] as const){
     await a.setColorScheme(mode)
     if(draws)await a.wait(150)
     await capture(a,"min-"+name+"-"+mode)
   }
 }
 await a.wait(200)
 for(const [tab,name] of [["数据","data"],["AI","ai"],["通用","general"],["行情","markets"]]){
   await a.press("role:tab["+tab+"]")
   await shot(name)
 }
 await a.press("label:OKX 公开行情 详情")
 await shot("detail")
 await a.scroll("最近的问题",400)
 await shot("history")
 await a.press("label:返回行情")
 await a.press("添加行情")
 await shot("add")
},30000)
test("控件",async()=>{
  const a=await open("./controls.tsx",{width:860,height:680,platform:"macos",reducedMotion:true})
  await a.keyboard.press("tab")
  await a.keyboard.press("tab")
  for(const mode of ["light","dark"] as const){
    await a.setColorScheme(mode)
    await a.hover("label:OKX 详情")
    if(draws)await a.wait(120)
    await capture(a,"controls-"+mode)
  }
})
test("大字长命令",async()=>{
  const a=await open("./fixture.tsx",{platform:"macos",storage:{scene:"long"},width:760,height:520,fontScale:1.2})
  await a.wait(200)
  await a.press("role:tab[AI]")
  for(const mode of ["light","dark"] as const){
    await a.setColorScheme(mode)
    if(draws)await a.wait(150)
    await capture(a,"min-commands-"+mode)
  }
})
