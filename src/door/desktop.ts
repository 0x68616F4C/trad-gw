import {feedOf} from "../base";
import {bool,number,word,type Ask,type Row} from "./protocol";

export const approval="approve";
export type Stage=typeof approval|"write"|"check"|"show";

export function forward(x:Row):Ask{
  const op=x.do;
  const name=()=>word(x.name,"模块名");
  switch(op){
    case "find":case "settings":return {do:op};
    case "draft":case "start":case "stop":return {do:op,name:name()};
    case "revoke":return {do:op,name:name(),host:word(x.host,"网站")};
    case "rollback":return {do:op,name:name(),n:number(x.n,"版本")};
    case "switch":return {do:op,feed:feedOf(JSON.stringify(x.feed)),on:bool(x.on,"on")};
    case "setting":return {do:op,key:word(x.key,"设置名"),value:x.value===undefined?undefined:word(x.value,"设置值")};
    default:throw Error("桌面端不支持这个操作，请检查命令");
  }
}
