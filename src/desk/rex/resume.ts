import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Recovery } from "../index";

function config() {
  return resolve(process.env.REX_CONFIG || join(process.env.XDG_CONFIG_HOME || join(homedir(),".config"),"rex/init.lua"));
}

const cmd=()=>[Bun.which("rex",{PATH:process.env.PATH})??"rex","--autostart=false","config"];
function reload() {
  if (!Bun.spawnSync([...cmd(),"reload"],{timeout:5000}).success)
    throw Error("重载失败，请用 rex config check 检查配置和服务器后重试");
}

const names = ["gw","gw-block"];
function check(file:string,on:boolean) {
  const p=Bun.spawnSync([...cmd(),"check",file,"--json"],{timeout:5000});
  if (!p.success) throw Error("请用 rex config check 检查配置，修正后再试");
  const result:unknown=JSON.parse(p.stdout.toString());
  if (!result || typeof result!=="object" || !("resume_rules" in result) || !Array.isArray(result.resume_rules))
    throw Error("无法检查恢复规则，请更新 Rex 后重试");
  const rules=result.resume_rules;
  for (const name of names) {
    const found=rules.some((r:unknown)=>r && typeof r==="object" && "name" in r && r.name===name);
    if (found!==on) throw Error("请检查 resume.trust."+name+" 是否冲突或未生效");
  }
}

export function recovery(exe:string,file=config(),apply=reload):Recovery {
  function block(created:boolean,program=exe){
    const path=JSON.stringify(program);
    const rules=`rex.set("resume.trust.gw", { command = { ${path} } })
rex.set("resume.trust.gw-block", { command = { ${path}, "block", rex.match.id } })`;
    // 前导换行也属于网关，原文件末尾可能没有换行。记下原文件是否存在。
    return `\n-- gw resume begin${created?" new":""}\n${rules}\n-- gw resume end\n`;
  }
  function read() {
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if (stat && !stat.isFile()) throw Error("请将配置放在普通文件中，不能直接修改链接或目录");
    const bytes=stat && readFileSync(file);
    const text=bytes?.toString() ?? "";
    if (bytes && !bytes.equals(Buffer.from(text))) throw Error("请先将配置转换成 UTF-8");
    // 只接受能逐字还原的完整片段，手改过的规则留给用户核对。
    const match=/\n-- gw resume begin( new)?\nrex\.set\("resume\.trust\.gw", \{ command = \{ ("(?:[^"\\]|\\.)*")/.exec(text);
    const program:unknown=match && JSON.parse(match[2]!);
    const created=!!match?.[1];
    const part=typeof program==="string" && program.startsWith("/") ? block(created,program) : undefined;
    return {text,stat,created,program,part:part&&text.includes(part)?part:undefined};
  }
  function set(on:boolean) {
    const {text,part,stat,created,program}=read();
    const rest=part?text.replace(part,""):text;
    if (/-- gw resume|resume\.trust\.gw(?![\w-])|resume\.trust\.gw-block(?![\w-])/.test(rest.replace(/["']\s*\.\.\s*["']/g,"")))
      throw Error("配置中有同名规则或网关片段已改动，请先手动核对 "+file);
    if (on ? part && program===exe : !part) return;
    if (stat && (stat.uid!==process.getuid?.() || !(stat.mode&0o200))) throw Error("配置只读，请先检查文件写权限");
    if (stat && on && !part) check(file,false);
    mkdirSync(dirname(file),{recursive:true,mode:0o700});
    const next=on?(part?text.replace(part,()=>block(created)):text+block(!stat)):!rest && created?undefined:rest;
    function replace(expected:string|undefined,value:string|undefined) {
      const tmp=file+"."+crypto.randomUUID()+".lua";
      try {
        if (value!==undefined) {
          writeFileSync(tmp,value,{flag:"wx",mode:0o600});
          if (value===next) check(tmp,on);
          if (stat) chmodSync(tmp,stat.mode&0o777);
        }
        const current=read();
        if ((current.stat?current.text:undefined)!==expected) throw Error("配置已变化，请刷新设置后再试");
        if (value===undefined) rmSync(file);
        else renameSync(tmp,file);
      } finally { rmSync(tmp,{force:true}) }
    }
    const original=stat?text:undefined;
    replace(original,next);
    try { apply() } catch(e) { replace(next,original); throw e }
  }
  return {
    title:"Rex 重启后自动恢复图",
    details:`开启会在 ${file} 添加两条规则，关闭只移除网关写入的片段。\nresume.trust.gw 允许启动 ${exe}\nresume.trust.gw-block 允许同一程序启动 block 编号`,
    state(){try{const {part,program}=read();return !!part && program===exe}catch{return false}},
    set,
  };
}
