import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {join} from "node:path";
import {gatewayArgv} from "../door";

export function login(home:string,root=homedir(),argv=gatewayArgv()){
  const label="local.gw.kernel."+Bun.hash(home).toString(16);
  const dir=join(root,"Library/LaunchAgents"),file=join(dir,label+".plist");
  const str=(s:string)=>"<string>"+Bun.escapeHTML(s)+"</string>";
  const command=[...argv,"kernel"].map(str).join("");
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key>${str(label)}
<key>ProgramArguments</key><array>${command}</array>
<key>RunAtLoad</key><true/>
<key>EnvironmentVariables</key><dict>
${process.env.GW_HOME?"<key>GW_HOME</key>"+str(home):""}
<key>PATH</key>${str(process.env.PATH??"/usr/bin:/bin")}
</dict></dict></plist>`;
  function state(){
    if(!existsSync(file))return "off";
    if(readFileSync(file,"utf8").includes("<array>"+command+"</array>"))return "on";
    const result=Bun.spawnSync(["/usr/bin/plutil","-extract","ProgramArguments","json","-o","-",file]);
    if(!result.success)return "moved";
    const args:unknown=JSON.parse(result.stdout.toString());
    return Array.isArray(args)&&args.at(-1)==="kernel"&&typeof args[0]==="string"&&
      args[0].startsWith("/")&&Bun.which(args[0])?"on":"moved";
  }
  function set(on:boolean){
    if(on){
      mkdirSync(dir,{recursive:true});
      const tmp=file+"."+crypto.randomUUID();
      try{
        writeFileSync(tmp,xml,{mode:0o600});
        renameSync(tmp,file);
      }finally{rmSync(tmp,{force:true})}
    }else{
      rmSync(file,{force:true});
      // 登录时加载的任务可能仍在运行，删文件不会卸载它。
      const job="gui/"+process.getuid!()+"/"+label;
      const ctl=(op:string)=>Bun.spawnSync(["/bin/launchctl",op,job]).success;
      if(ctl("print")&&!ctl("bootout")&&ctl("print"))
        throw Error("已取消下次启动，本次任务未能卸载，请退出登录后重试");
    }
  }
  return {state,set};
}
