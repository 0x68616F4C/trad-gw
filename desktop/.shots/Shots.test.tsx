import {open,test,expect} from "nsh/test"
const dir="/tmp/gw-orch/deskui-shots/"
for(const scene of ["normal","empty","missing","login","approve","write","check","denied","norex","offline","fail","done"]){
  test(scene,async()=>{
    const app=await open("../test/Fixture.tsx",{width:860,height:600,platform:"macos",storage:{scene}})
    const press=async(s:string)=>{await app.press(s);await app.wait(160)}
    const snap=async(name:string)=>{
      for(const mode of ["light","dark"] as const){
        await app.setColorScheme(mode)
        await app.wait(120)
        await app.screenshot(dir+name+"-"+mode+".png")
      }
    }
    await app.wait(450)
    if(scene==="normal"){
      await snap("markets")
      await press("label:OKX 详情")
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
        if(tab==="数据"){
          await press("备份")
          await snap("backup")
          await press("取消")
        }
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
    }else if(scene==="fail"){
      await press("label:启用 OKX")
      await app.wait(200)
      await snap(scene)
    }else{
      await press("role:button[添加行情]")
      if(scene!=="norex")await press("role:button[发给 AI]")
      await app.wait(400)
      await snap(scene)
    }
  },45000)
}
test("最小窗口和大字",async()=>{
 const a=await open("../test/Fixture.tsx",{platform:"macos",width:760,height:520,fontScale:1.2,reducedMotion:true})
 const shot=async(name:string)=>{
   for(const mode of ["light","dark"] as const){
     await a.setColorScheme(mode)
     await a.wait(150)
     await a.screenshot(dir+"min-"+name+"-"+mode+".png")
   }
 }
 await a.wait(200)
 for(const [tab,name] of [["数据","data"],["AI","ai"],["通用","general"],["行情","markets"]]){
   await a.press("role:tab["+tab+"]")
   await shot(name)
 }
 await a.press("label:OKX 详情")
 await shot("detail")
 await a.press("返回行情")
 await a.press("添加行情")
 await shot("add")
},30000)
test("控件",async()=>{
  const a=await open("../test/Controls.tsx",{width:860,height:680,platform:"macos",reducedMotion:true})
  await a.keyboard.press("tab")
  await a.keyboard.press("tab")
  for(const mode of ["light","dark"] as const){
    await a.setColorScheme(mode)
    await a.hover("label:OKX 详情")
    await a.wait(120)
    await a.screenshot(dir+"controls-"+mode+".png")
  }
})
