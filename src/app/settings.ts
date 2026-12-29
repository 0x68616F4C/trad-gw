import {lstatSync,readdirSync} from "node:fs";
import {join} from "node:path";
import type {Recovery} from "../desk";
import type {Feed} from "../base";
import type {Client,Found,Result} from "../door";
import {login} from "./login";
import type {Page} from "./page";

export function usage(home:string){
  function size(file:string){
    const stat=lstatSync(join(home,file),{throwIfNoEntry:false});
    return stat?.isFile()?stat.size:0;
  }
  const files=["store.db","store.db-wal","store.db-shm","kernel.log","kernel.log.1"];
  const tmp=join(home,"tmp");
  if(lstatSync(tmp,{throwIfNoEntry:false})?.isDirectory())
    for(const name of readdirSync(tmp))files.push(join("tmp",name));
  return files.reduce((n,f)=>n+size(f),0);
}
function format(bytes:number){
  return bytes>=1e9?(bytes/1e9).toFixed(2)+" GB":bytes>=1e6?(bytes/1e6).toFixed(1)+" MB":Math.ceil(bytes/1000)+" KB";
}

export function affected(blocks:Found["blocks"],name:string){
  function uses(f:Feed):boolean{
    return f.module===name||Object.values(f.from??{}).some(uses);
  }
  return blocks.filter(({menu:m})=>m.block==="chart"
    ?m.panes.some(p=>p.layers.some(l=>uses(l.feed))):uses(m.feed))
    .map(b=>b.block+" "+b.menu.title);
}

export function settings(c:Client,page:Page,home:string,run:(f:()=>Promise<void>)=>void,back:()=>void,root?:string,recovery?:Recovery){
  const job=login(home,root);
  let data:Result<"settings">,found:Found,red=false,disk="",auto="off",confirm="";
  let enabled=recovery?.state() ?? false;
  async function load(){
    const [info,list,color]=await Promise.all([c.call({do:"settings"}),c.call({do:"find"}),c.call({do:"setting",key:"colors"})]);
    enabled=recovery?.state() ?? false;
    auto=job.state();
    disk=format(usage(home));
    data=info;found=list;red=color==="red";confirm="";
  }
  function draw(){
    page.buttons("",["返回","刷新"],-1,i=>i?run(load):back());
    page.line();
    if(recovery){
      page.note(recovery.title,page.accent,true);
      for(const line of recovery.details.split("\n"))page.note(line,page.muted);
      page.buttons("",["关","开"],Number(enabled),i=>run(async()=>{
        try{recovery.set(!!i)}finally{enabled=recovery.state()}
      }));
      page.line();
    }
    page.note("硬盘占用  "+disk+"   ·   行情库、日志和导出文件",page.accent,true);
    page.note("一直收着  "+(data.kept.length?data.kept.length+" 份":"暂无"),page.muted);
    for(const f of data.kept)page.note("  "+[f.module,f.output,...Object.values(f.params)].join("  "));
    page.line();
    page.buttons("涨跌颜色",["绿涨红跌","红涨绿跌"],Number(red),i=>run(async()=>{
      red=await c.call({do:"setting",key:"colors",value:i?"red":"green"})==="red";
    }));
    page.line();
    page.buttons("开机启动",["关",auto==="moved"?"更新路径并开启":"开"],auto==="moved"?-1:Number(auto==="on"),i=>run(async()=>{
      job.set(!!i);auto=job.state();
    }));
    if(auto==="moved")page.note("程序路径变了，请更新路径，否则下次登录可能无法启动。",page.warn);
    page.note("登录 Mac 时启动。只有“一直收”的数据需要它。",page.muted);
    page.note("没人使用，也没有“一直收”的数据时，10 分钟后自动退出。",page.muted);
    page.line();
    page.note("已批准的网站",page.accent,true);
    if(!data.permits.length)page.note("还没有批准过网站",page.muted);
    for(const {name,host} of data.permits){
      const key=name+" "+host,asking=confirm===key;
      page.note(name+"  ·  "+host);
      if(asking){
        const charts=affected(found.blocks,name);
        page.note("将停用 "+name+"。"+(charts.length?"以下图里的相关数据会停更："+charts.join("、"):"没有图受影响。"),page.warn);
      }
      page.buttons("",asking?["确认收回","取消"]:["收回"],-1,i=>{
        if(i)confirm="";
        else if(!asking)run(async()=>{found=await c.call({do:"find"});confirm=key});
        else run(async()=>{
          await c.call({do:"revoke",name,host});
          await load();
          page.focus=page.scroll=0;
        });
      });
    }
  }
  return {load,draw,enabled:()=>enabled};
}
