import {problem} from "../../src/app/human"
import {stamp} from "./time"
import {signal,computed,effect,cleanup} from "nsh"
import {Action,Group,Hint,Modal,Row,Screen,Toggle} from "./ui"
import {explain,type Desk} from "./store"
import {title,type Result} from "./read"
import {Add} from "./Add"

type Source=Result<"find">["modules"][number]
function issue(d:Desk,m:()=>Source){
  const failed=computed(()=>{
    const last=m().versions[0]
    return last&&!last.ok&&!last.hidden?last.n:0
  })
  const reason=signal("")
  const name=m().name
  effect(()=>{
    const n=failed()
    if(!n){reason.set("");return}
    if(!d.online())return
    reason.set("")
    let stale=false
    cleanup(()=>{stale=true})
    d.ask("draft",{name}).then(v=>{
      if(stale||v?.n!==n||v.ok)return
      const bad=v.checks.find(c=>c.ok===false)
      reason.set("第 "+n+" 版没过，"+problem(bad?.say??"").reason)
    },e=>{if(!stale)d.say(explain(e))})
  })
  return ()=>{
    if(reason())return reason()
    const f=d.data().feeds.find(v=>v.feed.module===name&&["down","error"].includes(v.state.is))
    if(f)return problem(f.state.why??(f.state.is==="down"?"断开":"")).reason
    return !m().live&&m().errors.length?problem(m().errors[0]).reason:""
  }
}
function summary(m:Source){
  const def=m.manifest
  if(!def)return "还没有可用的版本"
  const gives=Object.values(def.gives).map(v=>v.title||"行情")
  const sites=def.goes?[...new Set([...def.goes.http.map(path=>path.split("/")[0]),...def.goes.socket])]:[]
  return gives.join("、")+"\n"+(sites.join("、")||"不访问网站")
}
export function Markets(p:{d:Desk}){
  const d=p.d
  const adding=signal(false),selected=signal("")
  const source=()=>d.data().modules.find(m=>m.name===selected())
  // 查登录要等几百毫秒，先用上次的结果打开，查完自己更新。
  function open(){adding.set(true);void d.inspect("all")}
  const add=()=> <Action add primary={!adding()} title="添加行情" disabled={!d.online()||!d.host()} press={open}/>
  return <If when={source()} else={
    <Screen title="行情" action={<If when={d.data().modules.length}>{add()}</If>}>
      <If when={d.data().modules.length} else={
        <If when={d.online()} else={<Hint text={d.status()}/>}>
          <Group><Row first title="添加交易所行情或指标，在 Rex 里看图。">{add()}</Row></Group>
        </If>}>
        <Group title="数据来源和指标">
          <Each of={d.data().modules} key={m=>m.name}>{(m,i)=>{
            const warning=issue(d,m)
            return <Row first={!i()} title={title(m())} note={summary(m())} issue={warning()}
              open={()=>selected.set(m().name)}>
              <Toggle name={"启用 "+title(m())} disabled={!d.online()} on={d.checked("m:"+m().name,m().live)}
                change={on=>{
                  const name=m().name
                  void d.toggle("m:"+name,on,v=>d.ask(v?"start":"stop",{name}))
                }}/>
            </Row>}}
          </Each>
        </Group>
      </If>
      <If when={adding()}><Add d={d} close={()=>adding.set(false)}/></If>
    </Screen>}>
    {m=><Detail d={d} item={m()} back={()=>selected.set("")}/>}
  </If>
}
function Detail(p:{d:Desk,item:Source,back:()=>void}){
  const d=p.d,name=p.item.name,sites=()=>d.permits().filter(v=>v.name===name)
  const confirm=signal<string|number|null>(null),busy=signal(false)
  const action=()=>typeof confirm()==="string"?"收回":"退回"
  const affected=()=>d.data().blocks.filter(b=>b.sources.has(name)).map(b=>b.id+" · "+b.title)
  async function submit(){
    const value=confirm()
    if(value===null||busy())return
    busy.set(true)
    await d.run(()=>typeof value==="string"?d.ask("revoke",{name,host:value}):d.ask("rollback",{name,n:value}))
    busy.set(false);confirm.set(null)
  }
  return <Screen title={title(p.item)} back={p.back}>
    <Group title="允许的网站">
      <If when={!sites().length}><Row first title="没有允许的网站"/></If>
      <Each of={sites()} key={s=>s.host}>{(s,i)=>
        <Row first={!i()} title={s().host}>
          <Action title="收回" name={"收回 "+s().host} disabled={!d.online()} press={()=>confirm.set(s().host)}/>
        </Row>}
      </Each>
    </Group>
    <Group title="版本">
      <Each of={p.item.versions} key={v=>v.n}>{(v,i)=>
        <Row first={!i()} title={"第 "+v().n+" 版"} note={stamp(v().at)}>
          <If when={v().n<(p.item.n??0)&&v().ok} else={<Hint text={v().n===p.item.n?"当前版本":v().hidden?"已收起":"检查没过"}/>}>
            <Action title="退回" name={"退回第 "+v().n+" 版"} disabled={!d.online()} press={()=>confirm.set(v().n)}/>
          </If>
        </Row>}
      </Each>
    </Group>
    <If when={p.item.errors.length}>
      <Group title="最近的问题">
        <Each of={p.item.errors.slice(0,5)}>{(err,i)=>
          <Row first={!i()} title={problem(err()).reason}/>}
        </Each>
      </Group>
    </If>
    <If when={confirm()!==null}>
      <Modal alert title={action()+"确认"} close={()=>confirm.set(null)} buttons={<>
        <Action title="取消" press={()=>confirm.set(null)}/>
        <Action title={"确认"+action()} press={submit} disabled={busy()||!d.online()}/>
      </>}>
        <Hint warn text={typeof confirm()==="string"?"收回 "+confirm()+" 后会停用 "+title(p.item)+"。":"将用第 "+confirm()+" 版替换当前版本，收起较新的版本。计算结果可能改变。"}/>
        <Hint text={affected().length?(action()==="收回"?"以下图会停止更新":"会影响这些图")+"\n"+affected().join("\n"):"没有图受影响"}/>
      </Modal>
    </If>
  </Screen>
}
