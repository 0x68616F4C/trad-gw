import {signal} from "nsh"
import {Action,Field,Group,Hint,Modal,Row,Screen,Toggle} from "./ui"
import type {Desk} from "./store"
import type {Result} from "./read"
import {explain} from "./store"
import {title} from "./read"

const states={off:"已停",live:"在收",down:"正在重连",error:"出错了",filling:"在补历史"}
type Stream=Result<"find">["feeds"][number]
export function period(s:string){
  const units:Record<string,string>={m:"分钟",h:"小时",d:"天",w:"周",M:"个月",s:"秒"}
  return s.replace(/^(\d+)([smhdwM])$/,(_,n,u)=>n+" "+units[u])
}
function describe(d:Desk,f:Stream){
  const source=d.data().modules.find(m=>m.name===f.feed.module)
  const output=source?.manifest?.gives[f.feed.output]?.title
  return [source?title(source):f.feed.module,output,...Object.values(f.feed.params).map(v=>period(String(v)))].filter(Boolean).join(" · ")
}
function who(d:Desk,f:Stream){
  const names=f.who.map(id=>{
    const parent=d.data().feeds.find(item=>item.key===id)
    if(parent)return describe(d,parent)
    return d.data().blocks.find(b=>b.where===id)?.title??(/agent|codex|claude/.test(id)?"AI":"图表")
  })
  return names.length?[...new Set(names)].join("、")+" 在用":"没人看"
}
export function Data(p:{d:Desk}){
  const d=p.d,show=signal(false),busy=signal(false),file=signal(""),error=signal("")
  const bytes=()=>d.host()?.disk??0
  const size=()=>bytes()>=1e9?(bytes()/1e9).toFixed(2)+" GB":(bytes()/1e6).toFixed(1)+" MB"
  async function save(){
    busy.set(true)
    try{
      const path=await d.ask("backup",{file:file().trim()})
      show.set(false);d.say("已备份到 "+path)
    }catch(e){error.set(explain(e))}
    finally{busy.set(false)}
  }
  return <Screen title="数据">
    <Group>
      <Row first title={"硬盘占用 "+size()} note={d.host()?.home}>
        <Action primary={!show()} title="备份" disabled={!d.online()||busy()} press={()=>{
          file.set(d.host()?.home+"/行情备份-"+Date.now()+".db");error.set("");show.set(true)
        }}/>
      </Row>
    </Group>
    <Group title="一直收：没人看的时候也接着收">
      <If when={!d.data().feeds.length}><Row first title="还没有在收的行情"/></If>
      <Each of={d.data().feeds} key={f=>f.key}>{(f,i)=>
        <Row first={!i()} title={describe(d,f())} note={states[f().state.is]+" · "+who(d,f())}
          issue={f().state.why?explain(f().state.why):""}>
          <Toggle name={"一直收 "+describe(d,f())} disabled={!d.online()} on={d.checked("f:"+f().key,f().always)}
            change={on=>{
              const {key,feed}=f()
              void d.toggle("f:"+key,on,v=>d.ask("switch",{feed,on:v}))
            }}/>
        </Row>}
      </Each>
    </Group>
    <If when={show()}>
      <Modal title="备份数据" close={()=>show.set(false)} buttons={<>
        <Action title="取消" press={()=>show.set(false)}/>
        <Action primary title={busy()?"正在备份":"保存"} disabled={busy()||!d.online()||!file().trim()} press={save}/>
      </>}>
        <Field name="保存到" value={file()} change={file.set}/>
        <If when={error()}><Hint text={error()}/></If>
      </Modal>
    </If>
  </Screen>
}
