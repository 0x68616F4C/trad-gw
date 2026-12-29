import {batch,cleanup,effect,computed,lifecycle,signal,untracked} from "nsh"
import {Application,currentWindow} from "nsh/desktop"
import {link,type Launch} from "./link"
import type {Result,Step} from "./read"

export function explain(e:unknown){
  const s=e instanceof Error?e.message:String(e)
  if(/拒绝|未批准|没有同意|没批准|未授权/.test(s))return "没有批准，什么都没改"
  if(/超时|timeout/i.test(s))return "等了太久，请稍后重试"
  if(/断开|连接|网络|ECONN|socket/i.test(s))return "连接中断了，请检查网络"
  return /[\u4e00-\u9fff]/.test(s)&&!/[a-zA-Z_]{4,}|\d{3,}/.test(s)?s.split("\n")[0]:"暂时没成功，请稍后再试"
}
export function store(start:Launch){
  const win=currentWindow()
  const status=signal("正在连"),online=()=>status()==="在线",notice=signal("")
  const data=signal<Result<"find">>({modules:[],feeds:[],blocks:[]})
  const host=signal<Result<"host">|undefined>(undefined)
  const ais=signal<Result<"ais">>([]), permits=signal<Result<"settings">["permits"]>([])
  const agent=signal(""),color=signal("green"),step=signal<Step|null>(null)
  const visible=computed(()=>lifecycle()!=="background" && win.state()?.visible!==false)
  let connected=false, again=false, reading:Promise<void>|undefined, timer:ReturnType<typeof setTimeout>|undefined
  function say(s:string){
    clearTimeout(timer)
    notice.set(s)
    timer=setTimeout(()=>notice.set(""),5000)
  }
  const api=link(start,()=>{connected=true;void refresh(true)},()=>{
    connected=false
    status.set("连不上，正在重连")
  },step.set)
  const ask=api.ask
  // 写入完成后至少再读一次。所有等待者共用同一个刷新队列。
  function refresh(full=false){
    if(!visible()||!connected)return
    if(reading){again ||= full;return reading}
    reading=drain(full)
    return reading
  }
  async function drain(full:boolean){
    do{
      again=false
      await load(full)
      full=true
    }while(again&&visible()&&connected)
    reading=undefined
  }
  async function load(full:boolean){
    try{
      const all=full||!online()
      const [d,extra]=await Promise.all([ask("find"),all?Promise.all([
        ask("host"),ask("ais"),ask("settings"),ask("setting",{key:"ai"}),ask("setting",{key:"colors"})
      ]):undefined])
      if(!connected)return
      batch(()=>{
        data.set(d)
        if(extra){
          const [h,a,p,id,c]=extra
          host.set(h);ais.set(a);permits.set(p.permits)
          agent.set(id??a.find(v=>v.state==="ready")?.id??"")
          color.set(c==="red"?"red":"green")
        }
        status.set("在线")
      })
    }catch{if(connected)api.reset()}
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
  let started=false
  effect(()=>{
    if(visible()){
      untracked(()=>{
        if(started)void refresh(true)
        else {started=true;api.connect()}
      })
      const poll=setInterval(()=>{if(online())void refresh()},2000)
      cleanup(()=>clearInterval(poll))
    }
  })
  cleanup(Application.on("quit",api.close))
  cleanup(()=>{connected=false;clearTimeout(timer);api.close()})
  return {data,host,ais,permits,agent,color,step,notice,say,online,status,ask,run,change,current,checked,toggle,refresh}
}
export type Desk=ReturnType<typeof store>
