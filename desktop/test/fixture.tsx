import {Storage} from "nsh"
import {boot} from "../src/Shell"
import {row,str} from "../src/read"
import {fake} from "./link"

Storage.getItem("scene").then(s=>{
  const start=fake(s??"normal")
  const calls=new Map<string,number>()
  boot((send,exit)=>{
    const child=start(send,exit)
    return {
      write(line){
        if(s==="counts"){
          const op=str(row(JSON.parse(line)).do)
          calls.set(op,(calls.get(op)??0)+1)
          void Storage.setItem(op,String(calls.get(op)))
        }
        child.write(line)
      },
      kill(){
        child.kill()
        if(s==="close"||s==="reconnect")void Storage.setItem("closed","yes")
      }
    }
  },async options=>s==="cancelSave"?null:"/tmp/"+options?.fileName,async path=>Storage.setItem("revealed",path))
})
