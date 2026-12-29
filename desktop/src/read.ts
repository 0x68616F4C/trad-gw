// 只保留界面要用的字段，图的来源也要递归检查。
type Read<T> = (x:unknown)=>T
function invalid():never { throw Error("网关回答不完整，请重试") }
export function row(x:unknown):Record<string,unknown>{
  if(!x || typeof x!=="object" || Array.isArray(x)) invalid()
  return x as Record<string,unknown>
}
export const str=(x:unknown)=>typeof x==="string"?x:invalid()
const bool=(x:unknown)=>typeof x==="boolean"?x:invalid()
const num=(x:unknown)=>typeof x==="number" && Number.isSafeInteger(x) && x>=0?x:invalid()
const list=<T>(read:Read<T>)=>(x:unknown):T[]=>Array.isArray(x)?x.map(read):invalid()
const optional=<T>(read:Read<T>)=>(x:unknown)=>x==null?undefined:read(x)
const one=<T extends string>(...values:T[])=>(x:unknown)=>values.find(v=>v===x)??invalid()
function dict<T>(read:Read<T>){
  return (x:unknown):Record<string,T>=>Object.fromEntries(Object.entries(row(x)).map(([k,v])=>[k,read(v)]))
}
function shape<T>(fields:{[K in keyof T]:Read<T[K]>}):Read<T>{
  return x=>{
    const source=row(x), out={} as T
    for(const k in fields) out[k]=fields[k](source[k])
    return out
  }
}
type Param=string|number|boolean
type Feed={module:string,output:string,params:Record<string,Param>,from?:Record<string,Feed>}
function feed(x:unknown,depth=0):Feed {
  if(depth>16) invalid()
  return shape({module:str,output:str,params:dict(v=>typeof v==="boolean"||typeof v==="number"?v:str(v)),
    from:optional(dict(v=>feed(v,depth+1)))})(x)
}
function block(x:unknown){
  const b=row(x), m=row(b.menu)
  const feeds=one("chart","book","table")(m.block)==="chart"
    ?list(shape({layers:list(shape({feed}))}))(m.panes).flatMap(p=>p.layers.map(l=>l.feed)):[feed(m.feed)]
  const sources=new Set<string>()
  function visit(f:Feed){sources.add(f.module); Object.values(f.from??{}).forEach(visit)}
  feeds.forEach(visit)
  return {id:str(b.block),title:str(m.title),where:optional(str)(b.where),sources}
}
const strings=list(str)
const manifest=shape({title:str,about:str,goes:optional(shape({http:strings,socket:strings})),
  gives:dict(shape({title:optional(str),kind:str}))})
const found=shape({
  modules:list(shape({name:str,live:bool,n:optional(num),manifest:optional(manifest),errors:strings,
    versions:list(shape({n:num,ok:bool,live:bool,at:num,hidden:optional(bool)}))})),
  feeds:list(shape({key:str,feed,always:bool,who:strings,
    state:shape({is:one("live","off","filling","down","error"),why:optional(str)})})),
  blocks:list(block)
})
const host=shape({build:str,home:str,disk:num,login:one("off","on","moved"),rex:bool,
  recovery:optional(shape({title:str,details:str,on:bool})),
  markets:list(shape({name:str,title:str,coins:strings,periods:strings,hosts:strings,builtin:bool}))})
const done=(x:unknown)=>x===true?true:invalid()
export const step=shape({at:one("approve","write","check","show"),say:str})
export const read={
  draft:optional(shape({n:num,ok:bool,checks:list(shape({ok:optional(bool),say:str}))})),
  find:found,host,login:host,recovery:host,
  ais:list(shape({id:one("codex","claude"),title:str,state:one("ready","missing","login","unknown"),help:str,connect:str})),
  settings:shape({permits:list(shape({name:str,host:str}))}),
  setting:optional(str),prompt:str,backup:str,add:shape({name:str,block:str}),
  start:done,stop:done,switch:done,revoke:done,rollback:done,cancel:()=>true
}
export type Result<K extends keyof typeof read>=ReturnType<typeof read[K]>
export type Step=ReturnType<typeof step>
export const title=(m:Result<"find">["modules"][number])=>m.manifest?.title||m.name
