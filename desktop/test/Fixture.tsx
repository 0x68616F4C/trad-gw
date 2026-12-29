import {Storage} from "nsh"
import {boot} from "../src/Shell"
import {fake} from "./link"

Storage.getItem("scene").then(s=>{
  const start=fake(s??"normal")
  boot((send,exit)=>{
    const child=start(send,exit)
    return {write:child.write,kill(){
      child.kill()
      if(s==="close")void Storage.setItem("closed","yes")
    }}
  })
})
