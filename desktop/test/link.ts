import okx from "../../src/app/starters/okx.json"
import binance from "../../src/app/starters/binance.json"
import hyper from "../../src/app/starters/hyperliquid.json"
import template from "../../src/app/starters/template.json"
import {row,str} from "../src/read"
import type {Launch} from "../src/link"

export function fake(scene:string):Launch {
  let attempt=0
  return (send,exit)=>{
    attempt++
    const emit=(x:unknown)=>send(JSON.stringify(x))
    const later=(fn:()=>void,ms:number)=>setTimeout(fn,ms)
    const markets=[okx,binance,hyper].map((m,i)=>({...m,builtin:i===0}))
    const exe="/Applications/行情网关.app/Contents/Resources/nsh/assets/bin/gw"
    const host={build:scene==="dev"?"dev":"1798508482060-9a3337f0-9278-4895-ac1c-bf71fce90485",home:"/Users/naoki/.gateway",
      disk:263592,login:"off",rex:scene!=="norex",markets,
      recovery:{on:false,title:"Rex 重启后自动恢复图",details:
        "开启会在 /Users/naoki/.config/rex/init.lua 添加两条规则，关闭只移除网关写入的片段。\nresume.trust.gw 允许启动 "+exe+"\nresume.trust.gw-block 允许同一程序启动 block 编号"}}
    const empty=scene==="empty"
    const modules=empty?[]:["OKX 公开行情","币安现货行情与逐笔成交","资金费率年化与结算间隔"].map((title,i)=>({
      name:["okx","binance","annual"][i],live:true,n:3,errors:i===0?["连接失败 ECONNRESET","行情时间不对"]:[],
      manifest:{title,about:"",goes:i<2?{http:[markets[i].hosts[0]],socket:[markets[i].hosts[1]]}:undefined,
        gives:{candles:{title:i===2?"年化资金费率":"K 线",kind:"candles"},...i===0?{book:{title:"买卖盘",kind:"book"},trades:{title:"成交",kind:"trades"}}:{}}},
      versions:(i?[4,3,2,1]:[3,2,1]).map(n=>({n,at:1798508482060-(4-n)*3600000,ok:n!==4&&n!==1,live:n===3,...i===2&&n===4&&{hidden:true}}))
    }))
    const feeds=empty?[]:["BTC","ETH","SOL","DOGE","ADA","XRP","LTC","DOT"].map((symbol,i)=>({
      key:symbol,feed:{module:"okx",output:"candles",params:{symbol:symbol+"-USDT",period:i%2?"15m":"1h"}},
      state:i===0&&scene==="down"?{is:"down",why:"连接失败"}:{is:"live",last:1798508482060},
      always:i%3===2,who:i%3===2?[]:["block:"+(i+1)]
    }))
    const blocks=feeds.flatMap(({feed,who},i)=>who.map(where=>({block:String(i+1),where,
      menu:{title:feed.params.symbol+" 现货 K 线",block:"chart",panes:[{layers:[{feed}]}]}})))
    const settings={permits:empty?[]:markets.slice(0,2).flatMap(m=>m.hosts.map(host=>({name:m.name,host}))),kept:[]}
    const prefs:Record<string,string>={ai:scene==="long"?"claude":"codex",colors:"green"}
    const ais=["codex","claude"].map((id,i)=>({id,title:i?"Claude Code":"Codex",path:scene==="missing"?null:"/usr/local/bin/"+id,
      state:scene==="missing"||scene==="builtin"||scene==="long"?"missing":scene==="login"?"login":"ready",
      help:scene==="login"?(i?"claude auth login":"codex login"):scene==="missing"||scene==="long"?
        (i?"curl -fsSL https://claude.ai/install.sh | bash":"npm install -g @openai/codex"):"",
      connect:id+" mcp add "+(i?"--scope user ":"")+"gateway -- '"+exe+"' mcp"}))
    let job=0,count=0
    function write(line:string){
      const q=row(JSON.parse(line)), id=q.id
      if(typeof id!=="number")throw Error("请用数字标识请求")
      const ok=(ok:unknown)=>emit({id,ok}),err=(err:string)=>emit({id,err})
      const mod=modules.find(m=>m.name===q.name)
      switch(q.do){
        case "find":
          count++
          if(scene==="timeout"&&attempt===1)return
          if(scene==="null"&&attempt===1)return ok(null)
          if(scene==="poll")modules[0].manifest.title="查询 "+count+" 次"
          if(scene==="race"&&count===2){
            const snapshot=JSON.stringify({id,ok:{modules,feeds,blocks}})
            return later(()=>{send(snapshot);later(()=>send(snapshot),500)},350)
          }
          if(scene==="broken"&&attempt===1)return send('{"id":')
          if(scene==="kill"&&attempt===1){later(exit,80)}
          if(scene==="reconnect"&&count===1){
            later(()=>emit({do:"link",on:false}),150)
            later(()=>emit({do:"link",on:true}),2200)
          }
          if(scene==="offline")later(()=>emit({do:"link",on:false}),300)
          return ok({modules,feeds,blocks,sessions:[],pick:null})
        case "host":return scene==="race"?later(()=>ok(host),50):ok(host)
        case "draft":return ok({n:4,ok:false,checks:[{ok:false,say:"缺少成交字段"}]})
        case "settings":return ok(settings)
        case "ais":return ok(ais)
        case "setting":{
          const key=str(q.key)
          if(!Object.hasOwn(prefs,key))return err("请选涨跌颜色或默认 AI")
          if(q.value!==undefined)prefs[key]=str(q.value)
          return ok(prefs[key])
        }
        case "start":case "stop":
          if(!mod)return err("找不到这份行情")
          if(scene==="fail")return later(()=>err("这份行情还在使用，无法停用"),180)
          return later(()=>{mod.live=q.do==="start";ok(true)},scene==="slow"?180:10)
        case "revoke":
          settings.permits=settings.permits.filter(p=>p.name!==q.name||p.host!==q.host)
          if(mod)mod.live=false
          return ok(true)
        case "rollback":if(mod&&typeof q.n==="number")mod.n=q.n;return ok(true)
        case "switch":
          for(const f of feeds)if(f.feed.params.symbol===row(row(q.feed).params).symbol)f.always=q.on===true
          return ok(true)
        case "login":host.login=q.on?"on":"off";return ok(host)
        case "recovery":host.recovery.on=q.on===true;return ok(host)
        case "backup":return scene==="reconnect"?later(()=>ok(q.file),300):scene==="exists"?err("备份文件已存在，请换一个文件名"):ok(q.file)
        case "prompt":{
          const m=markets.find(m=>m.name===q.market)!
          const words:Record<string,string>={title:m.title,name:m.name,market:m.market,hosts:m.hosts.join("、"),
            symbol:m.symbol.replace("{coin}",str(q.coin)),period:str(q.period)}
          return ok(template.replace(/\{(\w+)\}/g,(_,key:string)=>words[key]))
        }
        case "add":{
          job=id
          const push=(at:string,say:string)=>{if(job===id)emit({do:"step",at,say})}
          if(scene==="auth")return err("请先确认 AI 已登录：codex login\n内部信息")
          push("approve","请批准访问 www.okx.com、ws.okx.com")
          if(scene==="approve")return
          if(scene==="denied")return later(()=>err("没有批准，什么都没改"),150)
          later(()=>push("write",q.ai?"Codex 正在写模块":"正在检查自带 OKX 模块"),100)
          if(scene==="write")return
          later(()=>push("check","第 1 版 · 7 项通过 · 已上线，正在摆图"),220)
          if(scene==="check")return
          later(()=>{push("show","图已摆到 Rex");ok({name:q.market,block:"1"})},400)
          return
        }
        case "cancel":emit({id:job,err:"已取消"});job=0;return ok(true)
        default:return err("请使用桌面端支持的操作")
      }
    }
    return {write,kill(){}}
  }
}

// 同一份场景也能在终端用 bun test/link.ts 场景名运行。
declare const Bun:{argv:string[]}
if(typeof Bun!=="undefined"){
  const child=fake(Bun.argv[2]??"normal")(s=>console.log(s),()=>process.exit())
  void (async()=>{
    for await(const line of console as unknown as AsyncIterable<string>)if(line.trim())child.write(line)
  })()
}
