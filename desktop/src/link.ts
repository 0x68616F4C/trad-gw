import {spawn} from "process"
import {read,row,step,str,type Result,type Step} from "./read"

export type Launch=(line:(s:string)=>void,exit:()=>void)=>{write:(s:string)=>void,kill:()=>void}
export const launch:Launch=(line,exit)=>spawn("asset:/bin/gw",["link"],{stdin:"pipe",lines:true})
  .on("stdout",line).on("exit",exit)

export function link(start:Launch,refresh:()=>void,offline:()=>void,progress:(s:Step)=>void){
  let child:ReturnType<Launch>|undefined, serial=0, generation=0, stopped=false
  let retry:ReturnType<typeof setTimeout>|undefined
  const pending=new Map<number,{answer:(x:unknown)=>void,fail:(e:Error)=>void,timer:ReturnType<typeof setTimeout>}>()
  function reset(reason="网关断开了，正在重连"){
    generation++
    const old=child
    child=undefined
    for(const p of pending.values()){clearTimeout(p.timer);p.fail(Error(reason))}
    pending.clear()
    try{old?.kill()}catch{/* 进程可能已经退出。 */}
    if(!stopped){
      offline()
      clearTimeout(retry)
      retry=setTimeout(connect,1500)
    }
  }
  function receive(line:string){
    try{
      const x=row(JSON.parse(line))
      if(x.do==="link"){
        if(x.on===false) reset()
        else if(x.on===true) refresh()
        else reset()
        return
      }
      if(x.do==="step"){progress(step(x));return}
      if(typeof x.id!=="number")return reset()
      const p=pending.get(x.id)
      if(!p)return
      if("err" in x)p.fail(Error(str(x.err)))
      else p.answer(x.ok)
      clearTimeout(p.timer)
      pending.delete(x.id)
    }catch{reset("网关回答不完整，正在重连")}
  }
  function connect(){
    const g=++generation
    try{
      child=start(s=>{if(g===generation)receive(s)},()=>{if(g===generation)reset()})
      refresh()
    }catch{reset()}
  }
  function ask<K extends keyof typeof read>(op:K,args:object={}):Promise<Result<K>>{
    return new Promise((resolve,fail)=>{
      if(!child)return fail(Error("请等网关连上再试"))
      const id=++serial
      pending.set(id,{answer:x=>resolve(read[op](x) as Result<K>),fail,
        timer:setTimeout(()=>reset("网关没回答，正在重连"),op==="add"?1800000:op==="backup"||op==="start"?120000:12000)})
      try{child.write(JSON.stringify({...args,id,do:op})+"\n")}catch{reset()}
    })
  }
  return {connect,ask,reset,close(){stopped=true;clearTimeout(retry);reset()}}
}
