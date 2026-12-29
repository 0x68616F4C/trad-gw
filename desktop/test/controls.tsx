import {mount,signal,View} from "nsh"
import {Window} from "nsh/desktop"
import {Action,Field,Group,Modal,Notice,Pick,Row,Screen,Segment,Sidebar,Toggle,type Page} from "../src/ui"

function Controls(){
  const open=signal(false),page=signal<Page>("行情"),on=signal(true),value=signal("1"),text=signal("BTC")
  const items=["1 分钟","15 分钟","1 小时"].map((title,i)=>({title,value:String(i)}))
  return <View class="flex-1 flex-row bg-paper">
    <Sidebar page={page()} go={page.set} online status="在收 8 份"/>
    <View class="flex-1">
      <Screen title="控件" action={<Action add primary title="添加行情" press={()=>open.set(true)}/>}>
        <Group title="开关">
          <Row first title="OKX" note="www.okx.com" open={()=>open.set(true)}>
            <Toggle name="启用 OKX" on={on()} change={on.set} disabled={false}/>
          </Row>
          <Row title="一直收" issue="网关正在重连">
            <Toggle name="一直收" on={false} change={on.set} disabled/>
          </Row>
        </Group>
        <Group>
          <Row first title="周期"><Segment name="周期" items={items} value={value()} change={value.set}/></Row>
          <Row compact title="周期"><Pick name="选择周期" items={items} value={value()} change={value.set}/></Row>
          <Row title="默认设置">
            <Action title="保存" disabled press={()=>{}}/><Action title="取消" press={()=>open.set(false)}/>
          </Row>
        </Group>
        <Field name="币种" value={text()} change={text.set}/>
      </Screen>
      <Notice text="连接中断了，请检查网络"/>
    </View>
    <If when={open()}><Modal title="添加行情" close={()=>open.set(false)}
      buttons={<Action title="取消" press={()=>open.set(false)}/>}>
      <Field multi name="发给 AI 的话" value={text()} change={text.set}/>
    </Modal></If>
  </View>
}
mount(()=><Window id="main">{Controls}</Window>)
