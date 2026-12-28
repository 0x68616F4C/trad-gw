import { cleanParams, feedKey, feedOf, spanMs } from "../base";
import { row, word, strings, bool, type Client, type Row } from "../door";
import { kind, spanOf, units } from "../kinds";
import { checkMenu } from "../menu";
import { guide } from "./prompts";
import { download } from "./download";
import { collection, find, limit, local, output, parse, report, save } from "./words";

export type Context = {
  ask: Client["call"]; read?: boolean; home?: string; where?: string;
  delay?: (fn:()=>void,ms:number)=>ReturnType<typeof setTimeout>;
};

const str = {type:"string"}, obj = {type:"object"}, flag = {type:"boolean"};
const feed = {type:"object",properties:{module:str,output:str,params:obj,from:obj},
  required:["module","output","params"],additionalProperties:false,description:"照 find 填，算的在 from 按输入名填完整 feed"};
const time = {...str,description:"ISO 时间，省略时区按本机"};
function tool(name:string, description:string, properties:Row, required=Object.keys(properties)) {
  return {name,description,inputSchema:{type:"object",properties,required,additionalProperties:false},
    annotations:{readOnlyHint:["find","query","guide","draft"].includes(name)}};
}
export const tools = [
  tool("find","问行情先查这里，纯概念不用工具。查看收集方式、数据、块和选区。",{}),
  tool("query","取一段数据，含 from 不含 to。默认到现在，往前十个周期或十分钟。save 为 true、多页或太长时存 CSV。未下载完按返回的 from 续查。",{feed,from:time,to:time,save:flag},["feed"]),
  tool("guide","取写法。source 取数据，calc 计算，show 摆块，review 挑毛病。",{topic:{...str,enum:["source","calc","show","review"]}}),
  tool("draft","看模块最近一版清单、代码、检查和错误。",{name:str}),
  tool("propose","请用户批准模块访问新域名。说明用途，没批准就停。",{name:str,title:str,hosts:{type:"array",items:str},why:str}),
  tool("write","交一版模块，检查通过自动上线。先 guide 看写法。",{name:str,manifest:obj,code:str}),
  tool("show","在会话旁摆一块，只交 menu。比较多条序列先用 calc 统一单位和周期，再叠在同一格。带块编号 block 则替换，menu 为 null 则移除。先 guide 看菜单。",{block:str,menu:{type:["object","null"]}},["menu"]),
  tool("mark","把一句结论标在图上那一根，问到选区时用。跨周期显示，数值按标记时的行情固定。别写数字，用 {open} {high} {low} {close} {value} {change}。",{feed,at:time,text:str}),
  tool("switch","用户明说持续收就设 on:true，即使此刻在收也要核实收集方式。on:false 改为按需收。",{feed,on:flag}),
];

async function run(name:string, args:unknown, ctx:Context, signal:AbortSignal) {
  const spec = tools.find(t=>t.name===name && (!ctx.read || t.annotations.readOnlyHint));
  if(!spec) throw Error("请从 tools/list 选择可用工具");
  const a=row(args);
  for(const key of Object.keys(a)) if(!Object.hasOwn(spec.inputSchema.properties,key)) throw Error("请移除多余字段 "+key);
  for(const key of spec.inputSchema.required) if(!Object.hasOwn(a,key)) throw Error("请填写 "+key);
  const feed=()=>feedOf(JSON.stringify(a.feed));
  const module=()=>word(a.name,"name");
  const {ask}=ctx;
  switch(name){
    case "guide": return guide(word(a.topic,"topic"));
    case "find": return find(await ask({do:"find"}),ctx.where);
    case "query": {
      const started=performance.now();
      const f=feed();
      const to=a.to===undefined?Date.now()+1:parse(a.to);
      const start=a.from===undefined?undefined:parse(a.from);
      const csv=a.save===undefined?false:bool(a.save,"save");
      if(start!==undefined && start>=to) throw Error("请把 from 设在 to 之前");
      const found=await ask({do:"find"});
      const out=output(found,f);
      if(!out) throw Error("没有这份数据，请先 find 查模块和产出");
      f.params=cleanParams(out.params,f.params);
      const key=feedKey(f);
      const prior=found.feeds.find(x=>x.key===key);
      const from=start??to-10*(spanMs(String(f.params.period))??60000);
      signal.throwIfAborted();
      const collecting=!!prior && prior.state.is!=="off";
      const type=kind(out.kind);
      const latest=a.to===undefined && out.live && type && !spanOf(type,f.params);
      return download(ctx,f,out,found,[from,latest ? Number.MAX_SAFE_INTEGER : to],csv,collecting,signal,started);
    }
    case "draft": {
      const r=await ask({do:"draft",name:module()});
      if(!r) throw Error("没有这版模块，请先 find 查名字");
      return [report(r),...r.errors,JSON.stringify(r.manifest),r.code].join("\n");
    }
    case "propose": {
      const r=await ask({do:"propose",name:module(),title:word(a.title,"title"),
        hosts:strings(a.hosts,"hosts").map(x=>word(x,"hosts")),why:word(a.why,"why",4096)});
      word(r.say,"批准结果",4096);
      if(!bool(r.ok,"批准结果")) throw Error(r.say);
      return r.say;
    }
    case "write": {
      const r=await ask({do:"write",name:module(),manifest:row(a.manifest),code:word(a.code,"code",1024**2)});
      if(!bool(r.ok,"检查结果")) throw Error(report(r)+"\n请用 draft 核对后修正");
      return report(r);
    }
    case "show": {
      const block=a.block===undefined?undefined:word(a.block,"block");
      if(a.menu===null && !block) throw Error("请填要移除的 block 编号");
      let menu=null;
      const notes=new Set<string>();
      if(a.menu!==null) {
        row(a.menu);
        const found=await ask({do:"find"});
        menu=checkMenu(a.menu,f=>{
          const out=output(found,f);
          if(out?.live&&(out.past===false||out.past==="recent"))
            notes.add(f.module+"."+f.output+" "+JSON.stringify(f.params)+" "+collection(out,found.feeds.some(x=>x.key===feedKey(f)&&x.always)));
          return out?{kind:out.kind,...units(f,name=>found.modules.find(m=>m.name===name)?.manifest)}:"请先 find 查看可用产出";
        });
      }
      signal.throwIfAborted();
      const r=await ask({do:"show",block,menu});
      if(menu && r.here===false) return "菜单已换，但这块现在不在窗口里（块 "+word(r.block,"块编号")+"）";
      return (menu===null?"已移除":block?"已更新":"已放在这个会话旁边，")+"块 "+word(r.block,"块编号")+[...notes].map(x=>"\n"+x).join("");
    }
    case "mark": {
      const at=parse(a.at), text=word(a.text,"text",1024);
      if(/\p{N}/u.test(text)) throw Error("请删掉数字，用 {close} 等代替");
      if(await ask({do:"mark",feed:feed(),at,text})!==true) throw Error("未确认标记，请先查看图");
      return "已标记 "+local(at);
    }
    case "switch": {
      const on=bool(a.on,"on");
      if(await ask({do:"switch",feed:feed(),on})!==true) throw Error("未确认收集方式，请先 find 核实");
      return on?"已设为一直收":"已设为看的时候收";
    }
    default: throw Error("请从 tools/list 选工具");
  }
}

function reply(text:string,isError=false) {
  return {content:[{type:"text",text:text.length>limit?text.slice(0,limit-1).toWellFormed()+"…":text}],isError};
}

export async function call(name:string,args:unknown,ctx:Context) {
  const abort=new AbortController();
  const pending=Promise.withResolvers<ReturnType<typeof reply>>();
  const timer=(ctx.delay??setTimeout)(()=>{
    pending.resolve(reply(name==="write" ? "还在查，用 draft 看结果，别重复提交。" :
      name==="query" ? "查询超时，请缩短时段后重试。" : "操作超时，请用 find 核实后再试。"));
    abort.abort();
  },40000);
  async function task() {
    let text:string, error=false;
    try { text=await run(name,args,ctx,abort.signal) }
    catch(e) {
      error=true;
      text=e instanceof Error && /[一-龥]/.test(e.message)
        ? e.message.replace(/^Error: /,"") : "请检查内核连接和输入，用 find 核实后重试";
    }
    if(error && name==="query" && /超时|内核未及时回复/.test(text))
      text="查询超时，请缩短时段后重试。";
    else if(error && /^(版本不同|内核正在换版|正在切换内核)/.test(text))
      text="内核正在换版，请等待重连，用 find 或 draft 核实后再操作，别重复提交。";
    else if(error && /^(?:\d+ 秒内)?(未连上内核|无法连接内核|门没连上)/.test(text))
      text="网关连接中断，请停止操作，让用户检查 GW_HOME 权限和 kernel.log 后再试。";
    else if(error && /^内核连接(中断|已断开)/.test(text))
      text="网关连接中断，正在自动重连，请稍后用 find 核实，别重复提交。";
    if(text.length>limit && !abort.signal.aborted){
      const file=await save(ctx.home,text,abort.signal);
      text="完整结果 "+file+"\n"+text;
    }
    return reply(text,error);
  }
  try {return await Promise.race([pending.promise,task()])}
  catch {return reply("保存失败，请检查 GW_HOME/tmp 权限和磁盘空间",true)}
  finally { clearTimeout(timer) }
}
