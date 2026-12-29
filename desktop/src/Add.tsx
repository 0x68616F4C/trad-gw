import {effect,signal,cleanup} from "nsh"
import {Action,Field,Group,Hint,Modal,Pick,Row} from "./ui"
import {period} from "./Data"
import {explain,type Desk} from "./store"

const stages={approve:"等你按指纹",write:"AI 在写",check:"正在检查",show:"已摆到 Rex"}
export function Add(p:{d:Desk,close:()=>void}){
  const d=p.d,markets=()=>d.host()?.markets??[]
  const market=signal(markets().find(m=>m.builtin)??markets()[0])
  const coin=signal(market()?.coins[0]??""),span=signal(market()?.periods[0]??"")
  const ready=()=>d.ais().filter(a=>a.state==="ready")
  const ai=signal<string>(ready().find(a=>a.id===d.agent())?.id??ready()[0]?.id??"")
  const text=signal(""),error=signal(""),working=signal(false),loading=signal(false)
  const params=()=>({market:market()?.name,coin:coin(),period:span()})
  const complete=()=>!!(coin()&&span()&&(ai()||market()?.builtin))
  d.step.set(null)
  effect(()=>{
    const args=params()
    let stale=false
    cleanup(()=>{stale=true})
    error.set("");text.set("")
    if(!ai()||!args.coin||!args.period){loading.set(false);return}
    loading.set(true)
    d.ask("prompt",args).then(s=>{if(!stale)text.set(s)},e=>{if(!stale)error.set(explain(e))})
      .finally(()=>{if(!stale)loading.set(false)})
  })
  let closed=false
  function close(){
    closed=true
    if(working())void d.ask("cancel").catch(()=>{})
    p.close()
  }
  async function submit(){
    if(working())return
    working.set(true);error.set("");d.step.set(null)
    try{
      await d.ask("add",{...params(),ai:ai()||null,prompt:ai()?text():undefined})
      if(!closed){
        working.set(false);d.step.set({at:"show",say:"已摆到 Rex"})
        void d.refresh(true)
      }
    }catch(e){
      if(!closed){working.set(false);d.step.set(null);error.set(explain(e))}
    }
  }
  const done=()=>!working()&&d.step()?.at==="show"
  const sites=()=>market()?.hosts.join("、")||"不需要访问网站"
  return <Modal title="添加行情" close={close} buttons={<>
    <Action title={done()?"完成":working()?"不再等":"取消"} press={close}/>
    <If when={!working()&&!done()}>
      <Action primary title={ai()?"发给 AI":"添加"} disabled={!d.online()||!complete()||loading()||!!ai()&&!text().trim()} press={submit}/>
    </If>
  </>}>
    <If when={working()||done()} else={<>
      <Group>
        <Row compact first title="谁来写">
          <Pick name="谁来写" value={ai()||"builtin"} items={[
            {value:"builtin",title:"用自带的 OKX",disabled:!market()?.builtin},
            ...d.ais().map(a=>({title:a.title,value:a.id,disabled:a.state!=="ready"}))
          ]} change={v=>ai.set(ready().find(a=>a.id===v)?.id??"")}/>
        </Row>
        <Row compact title="交易所">
          <Pick name="交易所" value={market()?.name} items={markets().map(m=>({value:m.name,title:m.title,disabled:!m.builtin&&!ready().length}))}
            change={v=>{
              const m=markets().find(a=>a.name===v)
              if(!m)return
              market.set(m);coin.set(m.coins[0]);span.set(m.periods[0])
              if(!m.builtin&&!ai())ai.set(ready()[0].id)
            }}/>
        </Row>
        <Row compact title="币种">
          <Pick name="币种" value={coin()} items={market()?.coins.map(value=>({value,title:value}))??[]} change={coin.set}/>
        </Row>
        <Row compact title="周期">
          <Pick name="周期" value={span()} items={market()?.periods.map(value=>({value,title:period(value)}))??[]} change={span.set}/>
        </Row>
      </Group>
      <If when={ai()}><Field multi disabled={loading()} name="发给 AI 的话" value={text()} change={text.set}/></If>
      <If when={!ready().length}><Hint text="自带的 OKX 可以直接用。其他交易所请先到 AI 栏安装并登录。"/></If>
      <If when={!d.host()?.rex}><Hint text="请先打开 Rex，添加的图会在那里显示。"/></If>
      <If when={error()}><Hint warn text={error()}/></If>
    </>}>
      <If when={d.step()} else={<Hint text="正在添加…"/>}>{s=><>
        <Hint warn text={stages[s().at]}/>
        <If when={s().say!==stages[s().at]}><Hint text={s().say}/></If>
        <If when={s().at==="approve"}><Hint text={"会访问 "+sites()}/></If>
        <If when={s().at==="write"||s().at==="check"}><Hint text="关掉窗口也会接着做。"/></If>
      </>}</If>
    </If>
  </Modal>
}
