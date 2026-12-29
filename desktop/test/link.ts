import {row,str} from "../src/read"
import type {Launch} from "../src/link"

export function fake(scene:string):Launch {
  let attempt=0
  return (send,exit)=>{
    attempt++
    const emit=(x:unknown)=>send(JSON.stringify(x))
    const later=(fn:()=>void,ms:number)=>setTimeout(fn,ms)
    const markets=["OKX","Binance"].map((title,i)=>({title,name:title.toLowerCase(),hosts:[i?"api.binance.com":"www.okx.com"],builtin:!i,
      coins:["BTC","ETH","SOL"],periods:["1m","15m","1h","4h"]}))
    const host={build:"1.0.3",home:"/Users/naoki/.gw",disk:1240000000,login:"off",rex:scene!=="norex",
      recovery:{on:true,title:"Rex 重启后恢复图",details:"在 ~/.config/rex/init.lua 里允许恢复开始页和行情图。"},markets}
    const empty=scene==="empty"
    const modules=empty?[]:["OKX","Binance","移动平均线"].map((title,i)=>({
      name:markets[i]?.name??"mean",live:true,n:3,errors:i===1?["连接中断，请检查网络"]:[],
      manifest:{title,about:"",goes:i<2?{http:markets[i].hosts,socket:[]}:undefined,
        gives:{bars:{title:i===2?"收盘均价":"K 线",kind:"bars"},...i===0?{book:{title:"买卖盘",kind:"book"},trades:{title:"成交",kind:"trades"}}:{}}},
      versions:[3,2,1].map(n=>({n,at:1000,ok:true,live:n===3}))
    }))
    const feeds=empty?[]:["BTC","ETH","SOL","DOGE","ADA","XRP","LTC","DOT"].map((symbol,i)=>({
      key:symbol,feed:{module:"okx",output:"bars",params:{symbol:symbol+"-USDT",period:i%2?"15m":"1h"}},
      state:{is:"live",last:1000},always:i%3===1,who:i%3===1?[]:["图表"]
    }))
    const blocks=feeds.slice(0,2).map(({feed},i)=>({block:String(i+1),menu:{title:feed.params.symbol,block:"chart",panes:[{layers:[{feed}]}]}}))
    const settings={permits:markets.map(m=>({name:m.name,host:m.hosts[0]})),kept:[]}
    const prefs:Record<string,string>={ai:"codex",colors:"green"}
    const ais=["codex","claude"].map((id,i)=>({id,title:i?"Claude Code":"Codex",path:null,
      state:scene==="missing"?"missing":scene==="login"?"login":"ready",
      help:scene==="login"?id+" login":"npm install -g "+(i?"@anthropic-ai/claude-code":"@openai/codex"),
      connect:id+" mcp add gw -- gw mcp"}))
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
          if(scene==="offline")later(()=>emit({do:"link",on:false}),300)
          return ok({modules,feeds,blocks,sessions:[],pick:null})
        case "host":return scene==="race"?later(()=>ok(host),50):ok(host)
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
        case "backup":return ok(q.file)
        case "prompt":return ok("请接入 "+q.market+" 的 "+q.coin+" 行情，按 "+q.period+" 画 K 线。")
        case "add":{
          job=id
          const push=(at:string,say:string)=>{if(job===id)emit({do:"step",at,say})}
          if(q.ai===null)return ok({name:q.market,block:"1"})
          push("approve","请按指纹批准访问")
          if(scene==="approve")return
          if(scene==="denied")return later(()=>err("没批准"),150)
          later(()=>push("write","正在接入行情"),100)
          if(scene==="write")return
          later(()=>push("check","第 2 版，已通过 5 项检查"),220)
          if(scene==="check")return
          later(()=>{push("show","已摆到 Rex");ok({name:q.market,block:"1"})},400)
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
