import {View,Text,Scroll,type JSX} from "nsh"
import {Button,Switch,Radio,RadioGroup,Select,Input,Dialog,Tab,Tabs,type SelectItem} from "nsh/base"
import {titleBar} from "nsh/desktop"
import {Icon,touch,focus} from "./look"

type Kids={children?:JSX.Element}
export const tabs=["行情","数据","AI","通用"] as const
export type Page=typeof tabs[number]
export function Sidebar(p:{page:Page,go:(page:Page)=>void,online:boolean,status:string}){
  return <View class="w-[200px] border-r border-grid bg-grid/60 px-3 pb-5 gap-4">
    <View desktop={{windowDrag:true}} style={{height:titleBar().height||48}}/>
    <Tabs accessibilityLabel="设置" orientation="vertical" class="gap-1">
      <Each of={tabs} key={v=>v}>{v=>
        <Tab accessibilityLabel={v()} selected={p.page===v()} onPress={()=>p.go(v())}
          class={touch+" flex-row items-center gap-3 px-3 h-10 rounded-lg selected:bg-blue/15"}>
          <Icon name={v()} accent={p.page===v()}/>
          <Text class={p.page===v()?"text-ink text-sm font-semibold":"text-ink text-sm"}>{v()}</Text>
        </Tab>}
      </Each>
    </Tabs>
    <View class="flex-1"/>
    <View class="flex-row items-center gap-2 px-3">
      <Dot online={p.online}/><Hint text={p.status}/>
    </View>
  </View>
}
export function Dot(p:{online:boolean}){
  return <View class={p.online?"size-2 rounded-full bg-up":"size-2 rounded-full bg-gold"}/>
}
export function Screen(p:Kids&{title:string,action?:JSX.Element}){
  return <View class="flex-1">
    <View desktop={{windowDrag:true}} class="flex-row items-center gap-4 px-7 h-20">
      <Text  class="flex-1 text-xl text-ink font-semibold">{p.title}</Text>{p.action}
    </View>
    <Scroll class="flex-1" contentClass="grow gap-6 px-7 pb-7">{p.children}</Scroll>
  </View>
}
export function Group(p:Kids&{title?:string,note?:string}){
  return <View class="gap-2">
    <If when={p.title}><Text class="text-sm text-ink font-semibold">{p.title}</Text></If>
    <View class="rounded-xl border border-grid bg-grid/25 px-4">{p.children}</View>
    <If when={p.note}><Hint text={p.note!}/></If>
  </View>
}
export function Hint(p:{text:string,warn?:boolean}){
  return <Text class={p.warn?"text-sm text-ink":"text-sm text-muted"}>{p.text}</Text>
}
export function Notice(p:{text:string}){
  return <If when={p.text}><View class="mx-7 mb-4 p-3 rounded-lg bg-gold/15" accessibilityLiveRegion="polite">
    <Hint text={p.text} warn/>
  </View></If>
}
export function Row(p:Kids&{title:string,note?:string,issue?:string,first?:boolean,open?:()=>void,compact?:boolean}){
  const body=()=> <View class="flex-1 gap-1">
    <Text class="text-sm text-ink">{p.title}</Text>
    <If when={p.note}><Hint text={p.note!}/></If>
    <If when={p.issue}><View class="flex-row items-center gap-2">
      <Dot online={false}/><Text class="flex-1 text-sm text-ink">{p.issue}</Text>
    </View></If>
  </View>
  return <View class={"flex-row items-center gap-4 "+(p.compact?"min-h-12 py-2 ":"min-h-14 py-3 ")+(p.first?"":"border-t border-grid")}>
    <If when={!!p.open} else={body()}>
      <Button accessibilityLabel={p.title+" 详情"} class={touch+" flex-1 flex-row items-center gap-3 rounded-md p-2 -m-2"} onPress={()=>p.open?.()}>
        {body()}<Icon name="more"/>
      </Button>
    </If>{p.children}
  </View>
}
export function Action(p:{title:string,name?:string,primary?:boolean,add?:boolean,disabled?:boolean,press:()=>void}){
  return <Button accessibilityLabel={p.name??p.title} disabled={p.disabled} onPress={p.press}
    class={"h-8 flex-row gap-1 items-center justify-center rounded-md px-3 "+(p.primary?
      focus+" bg-blue hover:opacity-90 active:opacity-75 disabled:opacity-60":touch+" bg-grid")}>
    <If when={p.add}><Icon name="plus" inverse={p.primary}/></If>
    <Text class={p.primary?"text-paper text-sm font-semibold":"text-ink text-sm"}>{p.title}</Text>
  </Button>
}
export function Toggle(p:{name:string,on:boolean,disabled:boolean,change:(on:boolean)=>void}){
  return <Switch accessibilityLabel={p.name} disabled={p.disabled} checked={p.on} onChange={e=>p.change(e.checked)}
    class={focus+" rounded-full hover:opacity-85 active:opacity-70 disabled:opacity-60"}
    trackClass="rounded-full w-10 p-0.5 bg-muted/50 checked:bg-blue disabled:bg-muted"
    thumbClass="rounded-full size-5 bg-paper checked:translate-x-4"/>
}
type Choice={name:string,value:string,items:SelectItem[],change:(s:string)=>void,disabled?:boolean}
export function Segment(p:Choice){
  return <RadioGroup accessibilityLabel={p.name} axis="horizontal" class="flex-row rounded-lg bg-grid p-0.5">
    <Each of={p.items} key={v=>v.value}>{v=>
      <Radio accessibilityLabel={v().title} checked={v().value===p.value} disabled={p.disabled||v().disabled}
        class={touch+" h-7 rounded-md justify-center px-3 checked:bg-paper"} onChange={()=>p.change(v().value)}>
        <Text class="text-ink text-sm">{v().title}</Text>
      </Radio>}
    </Each>
  </RadioGroup>
}
export function Pick(p:Choice){
  return <Select accessibilityLabel={p.name} disabled={p.disabled} items={p.items} value={p.value}
    onChange={e=>{if(e.value)p.change(e.value)}} class={touch+" h-8 w-48 justify-center rounded-md bg-grid open:bg-blue/15"}
    trigger={<View class="flex-row items-center px-3 gap-2">
      <Text class="text-sm text-ink flex-1" >{p.items.find(i=>i.value===p.value)?.title??"请选择"}</Text><Icon name="down"/>
    </View>} popupClass="min-w-48 rounded-lg p-1 border border-grid bg-paper"
    itemClass={touch+" rounded-md h-8 px-3 text-ink text-sm selected:bg-grid"}/>
}
export function Field(p:{name:string,value:string,change:(s:string)=>void,multi?:boolean,disabled?:boolean}){
  return <View class="gap-2"><Hint text={p.name}/>
    <Input disabled={p.disabled} role="textbox" accessibilityLabel={p.name} value={p.value} onChange={e=>p.change(e.value)} multiline={p.multi}
      class={focus+" rounded-md border border-muted/50 text-sm text-ink px-2 py-2 hover:border-muted "+(p.multi?"h-20":"h-10")}/>
  </View>
}
export function Modal(p:Kids&{title:string,close:()=>void,buttons:JSX.Element,alert?:boolean}){
  return <Dialog open animation="none" role={p.alert?"alertdialog":"dialog"} accessibilityLabel={p.title}
    onOpenChange={e=>{if(!e.open)p.close()}} backdropClass="bg-muted/30"
    class="m-auto w-[480px] max-h-[94%] gap-4 p-5 rounded-2xl bg-paper border border-grid">
    <Text class="text-lg font-semibold text-ink">{p.title}</Text>
    <Scroll class="shrink" contentClass="gap-3">{p.children}</Scroll>
    <View class="flex-row justify-end gap-2">{p.buttons}</View>
  </Dialog>
}
