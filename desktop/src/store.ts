import {batch,cleanup,effect,computed,lifecycle,signal,untracked} from "nsh"
import {Application,currentWindow} from "nsh/desktop"
import {link,type Launch} from "./link"
import type {Result,Step} from "./read"

export function explain(e:unknown){
  const first=(e instanceof Error?e.message:String(e)).split(/\r?\n/)[0]
  return /[\u4e00-\u9fff]/.test(first)?first:"暂时没成功，请稍后再试"
}
export function store(start:Launch){
  const win=currentWindow()
  const status=signal("正在连"),online=()=>status()==="在线",notice=signal(""),saved=signal("")
  const data=signal<Result<"find">>({modules:[],feeds:[],blocks:[]})
  const host=signal<Result<"host">|undefined>(undefined)
  const ais=signal<Result<"ais">>([]), permits=signal<Result<"settings">["permits"]>([])
  const agent=signal(""),color=signal("green"),step=signal<Step|null>(null)
  const visible=computed(()=>lifecycle()!=="background" && win.state()?.visible!==false)
  let connected=false, again=false, reading:Promise<void>|undefined, timer:ReturnType<typeof setTimeout>|undefined
  function say(s:string,path=""){
    saved.set(path)
    clearTimeout(timer)
    notice.set(s)
    timer=setTimeout(()=>notice.set(""),5000)
  }
  let session=0
  const api=link(start,()=>{
    connected=true
    void refresh(true)
    inspect("all")
  },()=>{
    session++
    delete asking.host;delete asking.ais
    connected=false
    status.set("连不上，正在重连")
  },step.set)
  const ask=api.ask

  // 登录检查会启动外部程序，和行情轮询分开。同时只问一次，改了设置或断线就不认在途的回答。
  const asking:{host?:object,ais?:object}={}
  async function look<K extends "host"|"ais">(key:K,save:(v:Result<K>)=>void){
    if(!visible()||!connected||asking[key])return
    const mine=asking[key]={}
    try{const v=await ask(key);if(asking[key]===mine)save(v)}
    catch(e){if(asking[key]===mine)say(explain(e))}
    finally{if(asking[key]===mine)delete asking[key]}
  }
  function inspect(what:"all"|"host"|"ais"){
    if(what!=="ais")void look("host",host.set)
    if(what!=="host")void look("ais",ais.set)
  }
  async function setHost(key:"login"|"recovery",on:boolean){
    const turn=session
    const value=await ask(key,{on})
    if(turn!==session)return
    delete asking.host
    host.update(old=>old?{...old,[key]:value[key]}:value)
  }
  function refresh(full=false){
    if(!visible()||!connected)return
    if(reading){again ||= full;return reading}
    reading=drain(full)
    return reading
  }
  async function drain(full:boolean){
    do{
      again=false
      const turn=session
      try{
        const [d,extra]=await Promise.all([ask("find"),full?Promise.all([
          ask("settings"),ask("setting",{key:"ai"}),ask("setting",{key:"colors"})
        ]):undefined])
        if(turn!==session){full=true;continue}
        batch(()=>{
          data.set(d)
          if(extra){
            const [p,id,c]=extra
            permits.set(p.permits);agent.set(id??"")
            color.set(c==="red"?"red":"green")
          }
          status.set("在线")
        })
      }catch(e){if(turn===session)say(explain(e))}
      full=true
    }while(again&&visible()&&connected)
    reading=undefined
  }

  // 同一项只发一个请求，期间的点击合并成最后一次意图。刷新前保留已确认的值。
  const pending=signal<Record<string,string>>({})
  const current=(key:string,fallback:string)=>pending()[key]??fallback
  const busy=new Set<string>()
  async function change(key:string,value:string,save:(s:string)=>Promise<unknown>){
    if(!online())return
    pending.set({...pending(),[key]:value})
    if(busy.has(key))return
    busy.add(key)
    for(;;){
      const next=pending()[key]
      try{await save(next)}
      catch(e){say(explain(e))}
      if(!online())break
      if(next!==pending()[key])continue
      await refresh(true)
      if(!online()||next===pending()[key])break
    }
    busy.delete(key)
    const rest={...pending()}
    delete rest[key]
    pending.set(rest)
  }
  const toggle=(key:string,on:boolean,save:(v:boolean)=>Promise<unknown>)=>change(key,String(on),v=>save(v==="true"))
  const checked=(key:string,value:boolean)=>current(key,String(value))==="true"
  async function run(action:()=>Promise<unknown>){
    try{await action();await refresh(true);return true}
    catch(e){say(explain(e));return false}
  }
  // 子进程归启动它的那段代码管，那段一重跑就会杀掉它。所以在组件里启动，也不让组件跟着“是否可见”重跑。
  untracked(api.connect)
  effect(()=>{
    if(visible()){
      untracked(()=>{if(!reading)void refresh(true);inspect("all")})
      const poll=setInterval(()=>{if(connected)void refresh(!online())},2000)
      cleanup(()=>clearInterval(poll))
    }
  })
  cleanup(Application.on("quit",api.close))
  cleanup(()=>{connected=false;clearTimeout(timer);api.close()})
  return {data,host,ais,permits,agent:()=>agent()||ais().find(a=>a.state==="ready")?.id||"",color,step,notice,saved,inspect,setHost,say,online,status,ask,run,change,current,checked,toggle,refresh}
}
export type Desk=ReturnType<typeof store>
