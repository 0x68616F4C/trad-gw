import {open,test,expect} from "nsh/test"

test("真实网关",async()=>{
  const app=await open("./App.tsx",{width:860,height:600,platform:"macos"})
  const shot=async(name:string)=>{
    await app.wait(120)
    await app.screenshot("/tmp/gw-desktop-shots/"+name+".png")
    console.log(name,app.texts())
  }
  const press=async(key:string,name:string)=>{
    await app.press(key)
    await app.wait(300)
    await shot(name)
  }
  const tab=(title:string,name:string)=>press("role:tab["+title+"]",name)
  const toggle=async(label:string,on:boolean,name:string)=>{
    await press("label:"+label,name)
    expect(app.accessibility("label:"+label)?.checked).toBe(String(on))
  }
  try{
    await app.waitFor("role:button[添加行情]",{timeout:10000})
    await shot("01-empty")
    await press("role:button[添加行情]","02-add")
    expect(app.accessibility("label:谁来写")?.value).toBe("用自带的 OKX")
    await app.press("role:button[添加]")
    await app.waitFor("请按指纹批准。")
    await shot("03-approval")
    await app.waitUntil(()=>app.texts().some(s=>s.includes("项通过")||s==="完成"))
    await shot("04-check")
    await app.waitFor("完成",{timeout:32000})
    await shot("05-done")
    await press("完成","06-list")
    await tab("数据","07-data")
    await app.waitUntil(()=>app.texts().some(s=>s.includes("在收 ·")),{timeout:10000})
    await shot("08-live")
    const feed=app.texts().find(s=>s.includes("BTC-USDT")&&s.includes("K线"))
    if(!feed)throw Error("数据页缺少 K 线")
    await toggle("一直收 "+feed,true,"09-keep")
    await toggle("一直收 "+feed,false,"10-release")
    await app.press("备份")
    await app.waitFor("在访达里显示")
    await shot("11-backup")
    // 访达的替身会把窗口藏起再显示，gw link 不能跟着重启。
    await app.press("在访达里显示")
    await app.wait(1200)
    await shot("12-saved")
    await tab("通用","13-general")
    await press("label:红涨绿跌","14-red")
    await press("label:绿涨红跌","15-green")
    await toggle("开机启动",true,"16-login")
    await toggle("开机启动",false,"17-no-login")
    await toggle("Rex 重启后自动恢复图",true,"18-resume")
    await toggle("Rex 重启后自动恢复图",false,"19-no-resume")
    await tab("AI","20-ai")
    await press("label:Claude Code","20b-claude")
    await press("label:Codex","20c-codex")
    await tab("行情","21-markets")
    await toggle("启用 OKX 公开行情",false,"22-stop")
    await toggle("启用 OKX 公开行情",true,"23-start")
    await press("label:OKX 公开行情 详情","24-detail")
    await press("label:退回第 1 版","25-rollback")
    await press("确认退回","26-rolled")
    await press("label:收回 www.okx.com","27-revoke")
    await press("确认收回","28-revoked")
    await press("label:返回行情","29-stopped")
    expect(app.accessibility("label:启用 OKX 公开行情")?.checked).toBe("false")
    for(const [name,n] of [["kernel",30],["link",32]] as const){
      console.log("kill-"+name)
      await app.waitFor("连不上，正在重连")
      await shot(n+"-"+name+"-down")
      await app.waitFor("在收 0 份",{timeout:10000})
      await shot((n+1)+"-"+name+"-up")
    }
    await app.window("main").pressClose()
  }catch(e){
    await shot("error")
    throw e
  }
},90000)
