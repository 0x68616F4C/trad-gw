import {stamp} from "./time"
import {Clipboard,signal} from "nsh"
import {Action,Group,Row,Screen,Segment,Toggle} from "./ui"
import type {Desk} from "./store"

export function General(p:{d:Desk}){
  const d=p.d,h=()=>d.host(),recovery=()=>h()?.recovery
  return <Screen title="通用">
    <Group>
      <Row first title="涨跌颜色">
        <Segment name="涨跌颜色" disabled={!d.online()} value={d.current("colors",d.color())}
          items={[{value:"green",title:"绿涨红跌"},{value:"red",title:"红涨绿跌"}]}
          change={s=>d.change("colors",s,value=>d.ask("setting",{key:"colors",value}))}/>
      </Row>
    </Group>
    <Group>
      <Row first title="开机启动" issue={h()?.login==="moved"?"程序搬家了，重新开启以更新路径。":""}>
        <Toggle name="开机启动" on={d.checked("login",h()?.login==="on")} disabled={!d.online()}
          change={v=>d.toggle("login",v,on=>d.setHost("login",on))}/>
      </Row>
      <If when={recovery()}>{r=>
        <Row title={r().title} note={r().details}>
          <Toggle name={r().title} on={d.checked("recovery",r().on)} disabled={!d.online()}
            change={v=>d.toggle("recovery",v,on=>d.setHost("recovery",on))}/>
        </Row>}
      </If>
    </Group>
    <Group><Row first title="版本" note={stamp(h()?.build??"dev")}/></Group>
  </Screen>
}
const command=(s:string)=>/^(npm|curl|codex|claude)\s/.test(s)
const states={ready:"已登录",missing:"没安装",login:"还没登录",unknown:"暂时查不到，请检查安装和登录状态"}
export function Agents(p:{d:Desk}){
  const d=p.d
  const selected=()=>d.current("ai",d.agent())
  const agent=()=>d.ais().find(a=>a.id===selected())??d.ais()[0]
  async function copy(text:string){
    try{if(await Clipboard.writeText(text)!=="failed")return d.say("已复制命令")}catch{}
    d.say("复制失败，请手动复制")
  }
  return <Screen title="AI">
    <Group note={d.ais().some(a=>a.state==="ready")?"":"自带的 OKX 仍然可以用。"}>
      <Each of={d.ais()} key={a=>a.id}>{(a,i)=>
        <Row first={!i()} title={a().title+" · "+states[a().state]} codeNote={command(a().help)} note={a().state!=="ready"?a().help:""}>
          <If when={a().state!=="ready"&&command(a().help)}>
            <Action title="复制" name={"复制 "+a().title+" 的命令"} press={()=>copy(a().help)}/>
          </If>
        </Row>}
      </Each>
      <Row title="默认使用">
        <Segment name="默认使用" value={selected()} disabled={!d.online()}
          items={d.ais().map(a=>({value:a.id,title:a.title,disabled:a.state!=="ready"}))}
          change={s=>d.change("ai",s,value=>d.ask("setting",{key:"ai",value}))}/>
      </Row>
    </Group>
    <If when={agent()}>{a=>
      <Group title="在自己的会话里用网关">
        <Row first code title={a().connect}><Action title="复制命令" press={()=>copy(a().connect)}/></Row>
      </Group>}
    </If>
  </Screen>
}
