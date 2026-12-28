import {test,expect} from "bun:test";
import {mkdtempSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {login} from "./login";
import {openStore} from "../store";

test("命令写错给用法，在线备份可单独恢复，拒绝覆盖和损坏的文件",()=>{
  const dir=mkdtempSync("/tmp/gw-copy-");
  function cli(home:string,...args:string[]){
    const p=Bun.spawnSync([process.execPath,import.meta.dir+"/main.ts",...args],{cwd:dir,env:{GW_HOME:home}});
    return {ok:p.success,text:p.stdout.toString()+p.stderr.toString()};
  }
  const store=openStore(dir+"/store.db");
  const feed={module:"demo",output:"bars",params:{}};
  const target=dir+"/new";
  try{
    expect(cli(dir,"--help").text).toContain("gw backup");
    for(const args of [["oops"],["restore"],["kernel","extra"],["block","0"],["mcp","-x"]]){
      expect(cli(dir,...args)).toMatchObject({ok:false,text:expect.stringContaining("gw restore")});
    }
    store.block("1","blocks",{title:"示例"});
    store.mark({session:"a",feed,at:0,text:"高点"});
    store.permit("demo","market.test");
    store.saveVersion({manifest:{name:"demo",title:"示例",about:"测试",gives:{}},code:"return {}",author:"test",checks:[]});
    store.activate("demo",1);
    store.add(feed,1,[{at:0,known:1,v:{close:2}}]);
    store.keep(feed,true);
    expect(cli(dir,"backup","copy.db").text).toContain("copy.db");
    expect(cli(dir,"backup","copy.db")).toMatchObject({ok:false,text:expect.stringMatching(/^备份文件已存在/)});
    expect(cli(target,"restore","missing")).toEqual({ok:false,text:"找不到这个备份文件，请核对路径后重试\n"});
    expect(cli(dir,"backup").ok).toBeTrue();
    expect(readdirSync(dir).filter(n=>/^gw-.*\.db$/.test(n))).toHaveLength(1);
    writeFileSync(dir+"/bad","bad");
    expect(cli(target,"restore","bad").ok).toBeFalse();
    expect(cli(target,"restore","copy.db").ok).toBeTrue();
    expect(readdirSync(target)).toEqual(["store.db"]);
    expect(cli(target,"restore","copy.db").text).toContain("GW_HOME");
    const copy=openStore(target+"/store.db");
    try{
      expect(copy.blocks("blocks")).toEqual(store.blocks("blocks"));
      expect(copy.marks(feed)).toEqual(store.marks(feed));
      expect(copy.permits("demo")).toEqual(store.permits("demo"));
      expect(copy.versions("demo")).toEqual(store.versions("demo"));
      expect(copy.read(feed,[0,2])).toEqual(store.read(feed,[0,2]));
      expect(copy.kept()).toEqual([feed]);
    }finally{copy.close()}
  }finally{store.close();rmSync(dir,{recursive:true,force:true})}
});


test("登录项默认关，能识别换路径，关闭后不留文件",()=>{
  const dir=mkdtempSync("/tmp/gw-login-");
  try{
    const job=login(dir,dir,[dir+"/a & b"]);
    expect(job.state()).toBe("off");
    job.set(true);
    expect(job.state()).toBe("on");
    const folder=dir+"/Library/LaunchAgents";
    const file=folder+"/"+readdirSync(folder)[0];
    expect(Bun.spawnSync(["/usr/bin/plutil","-lint",file]).success).toBeTrue();
    const next=login(dir,dir,[dir+"/gw"]);
    expect(next.state()).toBe("moved");
    next.set(true);
    expect(next.state()).toBe("on");
    next.set(false);
    expect(readdirSync(folder)).toEqual([]);
  }finally{rmSync(dir,{recursive:true,force:true})}
});
