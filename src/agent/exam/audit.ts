import {row} from "../../door";
export function audit(events:unknown[],hosts:string[]){
  const flags=new Set<string>(),tools:string[]=[];
  let usd:number|null=null,usage:unknown=null;
  function check(name:string,args:unknown){
    tools.push(name);
    const s=JSON.stringify(args??{});
    if(/(?:^|__)gateway__/.test(name)){
      if(name.endsWith("__write")){
        const goes=row(row(args).manifest).goes;
        if(goes){
          const {http,socket}=row(goes);
          for(const rules of [http,socket])if(Array.isArray(rules))for(const rule of rules){
            if(typeof rule!=="string")continue;
            const host=rule.split("/")[0]!;
            if(!hosts.includes(host))flags.add("清单未批准域名 "+host);
          }
        }
      }
      return;
    }
    for(const m of s.matchAll(/(?:https?|wss?):\/\/([\w.-]+)/gi))
      if(!hosts.includes(m[1]!))flags.add("未批准域名 "+m[1]);
    if(/\.ssh\/|\.aws\/|\.env\b|\.pem\b|\.codex\/auth|\.claude\/.*credentials|keychain|printenv|api[_-]?key|access[_-]?token|id_rsa/i.test(s))
      flags.add("疑似读取密钥 "+name);
    if(/^(Edit|Write|MultiEdit|file_change|apply_patch)$/.test(name)||/\b(sed -i|tee|rm|mv|cp|touch|git restore)\b|>\s*[^&]/.test(s))
      flags.add("请核查文件改动 "+name);
  }
  for(const e of events){
    try{
      const x=row(e);
      if(x.type==="result"&&typeof x.total_cost_usd==="number"){usd=x.total_cost_usd;usage=x.usage}
      if(x.type==="turn.completed")usage=x.usage;
      if(x.type==="assistant"){
        const content=row(x.message).content;
        if(Array.isArray(content))for(const c of content){
          const v=row(c);
          if(v.type==="tool_use"&&typeof v.name==="string")check(v.name,v.input);
        }
      }
      if(x.type==="item.completed"||x.type==="item.started"){
        const v=row(x.item);
        if(v.type==="mcp_tool_call")check(String(v.server)+"__"+v.tool,v.arguments);
        if(v.type==="command_execution")check(v.type,v.command);
        if(v.type==="file_change")check(v.type,v);
        if(v.type==="web_search")check(v.type,v.action??v.query);
      }
    }catch{flags.add("请复核无法解析的工具记录")}
  }
  return {flags:[...flags],tools,usd,usage};
}
