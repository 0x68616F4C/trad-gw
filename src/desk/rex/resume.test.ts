import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { recovery } from "./resume";

test("只移除自己写入的两条规则，保留换行、后加内容和原本不存在的文件",()=>{
  const dir=mkdtempSync("/tmp/gw-config-"),file=dir+"/sub/init.lua";
  let count=0;
  const config=recovery('/tmp/有 "引号"/gw',file,()=>{count++});
  try {
    expect(config.state()).toBeFalse();
    config.set(true);
    expect(config.state()).toBeTrue();
    config.set(true);
    config.set(false);
    expect(existsSync(file)).toBeFalse();
    expect(count).toBe(2);
    for(const before of ["","-- 原文","-- 原文\r\n"]){
      writeFileSync(file,before);
      config.set(true);
      const on=readFileSync(file,"utf8");
      expect(on).toContain("resume.trust.gw-block");
      writeFileSync(file,on+"-- 后加\n");
      config.set(false);
      expect(readFileSync(file,"utf8")).toBe(before+"-- 后加\n");
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
});

test("同名规则、用户修改、只读、链接和重载失败都不破坏配置",()=>{
  const dir=mkdtempSync("/tmp/gw-config-"),file=dir+"/init.lua";
  const config=recovery("/tmp/gw",file,()=>{});
  try {
    for(const text of ['rex.set("resume.trust.gw",false)',"rex.set('resume.trust.gw-block',false)",'rex.set("resume.trust.".."gw",false)',"语法错误"]){
      writeFileSync(file,text);
      expect(()=>config.set(true)).toThrow();
      expect(readFileSync(file,"utf8")).toBe(text);
    }
    writeFileSync(file,"-- 原文");
    expect(()=>recovery("/tmp/gw",file,()=>{throw Error("重载失败")}).set(true)).toThrow();
    expect(readFileSync(file,"utf8")).toBe("-- 原文");
    config.set(true);
    const edited=readFileSync(file,"utf8").replace("block","changed");
    writeFileSync(file,edited);
    expect(()=>config.set(false)).toThrow();
    expect(readFileSync(file,"utf8")).toBe(edited);
    writeFileSync(file,"-- 原文");
    chmodSync(file,0o444);
    expect(()=>config.set(true)).toThrow();
    chmodSync(file,0o600);
    symlinkSync(file,dir+"/link");
    expect(()=>recovery("/tmp/gw",dir+"/link",()=>{}).set(true)).toThrow();
    expect(readFileSync(file,"utf8")).toBe("-- 原文");
  }finally{rmSync(dir,{recursive:true,force:true})}
});
