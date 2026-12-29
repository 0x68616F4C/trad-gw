import {Agents,General} from "./Settings"
import {Data} from "./Data"
import {mount,signal,View,cleanup} from "nsh"
import {Window,Application,FileDialog,revealPath} from "nsh/desktop"
import {Sidebar,Notice,type Page} from "./ui"
import {store} from "./store"
import type {Launch} from "./link"
import {Markets} from "./Markets"

export function boot(start:Launch,saveFile=FileDialog.saveFile,reveal=revealPath){
  function Shell(){
    const d=store(start),page=signal<Page>("行情")
    function go(v:Page){
      if(page()===v)return
      page.set(v)
      if(v==="AI")void d.inspect("ais")
      if(v==="通用"||v==="数据")void d.inspect("host")
      void d.refresh(true)
    }
    cleanup(Application.on("reopen",()=>Window.get("main")?.focus()))
    const count=()=>d.data().feeds.filter(f=>["filling","live"].includes(f.state.is)).length
    return <View class="flex-1 flex-row bg-paper">
      <Sidebar page={page()} go={go} online={d.online()} status={d.online()?"在收 "+count()+" 份":d.status()}/>
      <View class="flex-1">
        <If when={page()==="行情"}><Markets d={d}/></If>
        <If when={page()==="数据"}><Data d={d} saveFile={saveFile}/></If>
        <If when={page()==="AI"}><Agents d={d}/></If>
        <If when={page()==="通用"}><General d={d}/></If>
        <Notice text={d.notice()} reveal={d.saved()?()=>reveal(d.saved()).catch(()=>d.say("请在访达中打开备份所在的文件夹")):undefined}/>
      </View>
    </View>
  }
  mount(()=><Window id="main">{Shell}</Window>)
}
