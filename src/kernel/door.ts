import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import type { Store } from "../store";
import {
  authorize, bool, older, hello, id, lines, number, opening, outbox, strings, word,
  type Hello, type Id, type Row,
} from "../door";
import type { Modules } from "./modules";
import { openBlocks } from "./blocks";

type Options = {
  path:string; build:string; argv:string[]; modules:Modules; store:Store;
  count(n:number):void; replace(build:string):void;
};
type Peer = {
  read(bytes:Buffer):void;
  drain():void;
  close():void;
  send:ReturnType<typeof outbox>["send"];
};
type Socket = Bun.Socket<Peer>;
type Job = { open:boolean; resolve(x:string):void; reject(e:Error):void; timer:ReturnType<typeof setTimeout> };

function reason(e: unknown) {
  return (e instanceof Error ? e.message : String(e)).replace(/^(Error: )+/, "");
}

export function openDoor({path,build,argv,modules,store,count,replace}:Options) {
  const sockets=new Set<Socket>();
  const charts=new Set<Socket>();
  const jobs=new Map<Id,Job>();
  let desk:Socket|undefined, serial=0, guests=0, closing=false;
  const blocks=openBlocks({store,modules,argv,desk(msg) {
    if (!desk) throw Error("窗口服务未连接，请重开网关后再操作");
    if (jobs.size>=32) throw Error("界面还没处理完，请稍后再试");
    const key=++serial;
    const p=Promise.withResolvers<string>();
    const timer=setTimeout(()=>{
      jobs.delete(key);
      p.reject(Error("界面 5 秒未回复，请检查窗口后再试"));
    },5000);
    jobs.set(key,{...p,timer,open:msg.do==="open"});
    desk.data.send({...msg,id:key});
    return p.promise;
  }});

  function answer(x:Row) {
    const key=id(x.id), job=jobs.get(key);
    if (!job) return;
    jobs.delete(key);
    clearTimeout(job.timer);
    try {
      if ("err" in x) throw Error(word(x.err,"err",4096));
      if (!job.open && x.ok!==true) throw Error("窗口没有确认操作，请查看窗口后再试");
      job.resolve(job.open?word(x.ok,"where"):"");
    } catch(e) {job.reject(Error(reason(e)));}
  }

  function peer(socket:Socket):Peer {
    let h:Hello|undefined, who="", joined=false, dead=false;
    let view:ReturnType<typeof blocks.attach>|undefined;
    const busy=new Set<Id>();
    const box=outbox(b=>socket.write(b),()=>socket.terminate());
    const send=box.send;
    function join(x:Row) {
      h=hello(x);
      if (h.as==="desk" && h.build!==build) throw Error("窗口服务版本不同，请重开网关");
      if (h.build!==build && !older(h.build,build)) {
        send({do:"welcome",build});
        return;
      }
      if (h.as==="desk") {
        if(desk) throw Error("已有界面连接，请先关闭旧的窗口服务");
        desk=socket;
      }
      const initial=h.as==="block" && h.block ? blocks.get(h.block) : undefined;
      who=h.where ?? initial?.where ?? h.as+":"+crypto.randomUUID();
      view=blocks.attach(h,who,send,box.discard);
      send({do:"welcome",build});
      if (h.as==="block") {
        charts.add(socket);
        view.visibility();
        send({do:"colors",red:store.setting("colors")==="red"});
      }
      if (initial) view.menu(initial);
      socket.timeout(0);
      joined=true;
      if (h.as!=="desk") count(++guests);
    }
    function span(x:Row):[number,number] {
      const from=number(x.from,"from"),to=number(x.to,"to");
      if(from>=to) throw Error("请让 from 早于 to，时间用毫秒");
      return [from,to];
    }
    async function request(x:Row) {
      const op=authorize(h!,x.do);
      const name=()=>word(x.name,"name");
      switch(op) {
        case "find": return {modules:modules.list(),sessions:store.sessions(),feeds:modules.hub.list(),blocks:blocks.list(h!.as==="agent" ? who : undefined),pick:blocks.notes.latest(h!.as==="block" ? h!.block : undefined)};
        case "draft": return modules.draft(name());
        case "query": return await modules.hub.query(who,blocks.feed(x.feed),span(x));
        case "propose": {
          const hosts=strings(x.hosts,"hosts");
          if (new Set(hosts).size>5) throw Error("每次最多申请 5 个网站，请分开申请");
          return await modules.propose(who,{name:name(),hosts,title:word(x.title,"title"),why:word(x.why,"why",4096)});
        }
        case "write": return await modules.submit(who,{name:name(),code:word(x.code,"code",1024**2),manifest:x.manifest});
        case "undo": await view!.undo(); break;
        case "show": return await blocks.show(who,x);
        case "mark": {
          const feed = blocks.feed(x.feed);
          const at = number(x.at, "at");
          const text = word(x.text, "text", 1024);
          await blocks.notes.add(who, feed, at, text);
          break;
        }
        case "forget":
          blocks.notes.forget(word(x.session, "session"));
          break;
        case "switch": modules.hub.always(blocks.feed(x.feed),bool(x.on,"on")); break;
        case "use": case "drop": case "more": view!.change(op,x);break;
        case "pick": blocks.notes.pick(h!.block??who,blocks.feed(x.feed),span(x));break;
        case "open": {
          const o=opening(x);
          if (!desk) throw Error("窗口服务未连接，请重开网关后再操作");
          return await blocks.desk({do:"open",...o,beside:o.beside??h!.where});
        }
        case "rollback": modules.rollback(who,name(),number(x.n,"n"));break;
        case "stop": modules.stop(who,name());break;
        case "start": await modules.start(who,name());break;
        case "settings": return {permits:store.grants(),kept:store.kept()};
        case "revoke": modules.revoke(who,name(),word(x.host,"host"));break;
        case "setting": {
          if("value" in x && h!.as!=="start") throw Error("无权修改设置，请在开始页操作");
          const key=word(x.key,"key");
          if(key==="colors" && "value" in x){
            if(x.value!=="green"&&x.value!=="red")throw Error("涨色请选 green 或 red");
            store.setting(key,x.value);
            for(const chart of charts)chart.data.send({do:"colors",red:x.value==="red"});
            return x.value;
          }
          if (key!=="theme" && key!=="ai" && key!=="colors") throw Error("key 请填 theme、colors 或 ai");
          return store.setting(key,"value" in x ? word(x.value,"value") : undefined);
        }
        case "seen": blocks.seen(word(x.where,"where"),bool(x.here,"here"),bool(x.visible,"visible"));break;
      }
      return true;
    }
    const read=lines(1024**2,x=>{
      if(dead || closing) return;
      if(!h) return join(x);
      if(!joined) {
        if(x.do!=="replace" || x.build!==h.build) throw Error("版本不同，请先切换内核");
        replace(h.build);
        return;
      }
      if(socket===desk && !("do" in x)) return answer(x);
      const key=id(x.id);
      if(busy.has(key) || busy.size>=64) throw Error("请用不同 id，且同时最多 64 个请求");
      busy.add(key);
      void request(x).then(ok=>{
        if(!dead) send({id:key,ok});
      }).catch(e=>{
        if(!dead) send({id:key,err:reason(e)});
      }).finally(()=>busy.delete(key));
    });
    return {read,send,drain:box.drain,close() {
      if(dead) return;
      dead=true;
      charts.delete(socket);
      sockets.delete(socket);
      if(socket===desk) {
        desk=undefined;
        blocks.unwatch();
        for(const job of jobs.values()) {
          clearTimeout(job.timer);
          job.reject(Error("窗口服务已断开，请重开网关后再试"));
        }
        jobs.clear();
      }
      view?.close();
      if(joined && h?.as!=="desk") count(--guests);
    }};
  }

  const old=lstatSync(path,{throwIfNoEntry:false});
  if(old) {
    if(!old.isSocket()) throw Error("gw.sock 不是套接字，请保留原文件并换一个 GW_HOME");
    unlinkSync(path);
  }
  const server=Bun.listen<Peer>({unix:path,socket:{
    open(socket) {
      socket.data=peer(socket);
      sockets.add(socket);
      socket.timeout(3);
    },
    data(socket,bytes) {
      try {socket.data.read(bytes);} catch(e) {
        socket.data.close();
        socket.end(JSON.stringify({err:reason(e)})+"\n");
      }
    },
    drain(socket) {socket.data.drain();},
    close(socket) {socket.data?.close();},
    error(socket) {socket.terminate();},
    timeout(socket) {socket.terminate();},
  }});
  chmodSync(path,0o600);
  // 提交可能在请求超时后才上线，跟随实际切换时刻重试。
  const changed = modules.hub.changed;
  modules.hub.changed = name => {
    changed(name);
    if (modules.source(name)) blocks.retry(name);
  };
  return {
    close(next?:string) {
      modules.hub.changed = changed;
      closing=true;
      for (const socket of sockets) {
        if(next) socket.data.send({do:"restart",build:next});
        socket.data.close();
        socket.terminate();
      }
      server.stop(true);
      if(lstatSync(path,{throwIfNoEntry:false})?.isSocket()) unlinkSync(path);
    },
  };
}
