import {homedir,userInfo} from "node:os";

export function fallback(){
  const home=homedir();
  return [process.env.PATH,home+"/.local/bin",home+"/.bun/bin",home+"/.npm-global/bin",
    "/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin","/usr/sbin","/sbin"].filter(Boolean).join(":");
}

export async function loginPath(signal:AbortSignal){
  const path=fallback();
  let timer:Timer|undefined;
  try{
    const shell=process.env.SHELL||userInfo().shell||"/bin/zsh";
    // 用外部命令取导出的值，fish 的 $PATH 在 shell 内是列表。
    const tag=crypto.randomUUID();
    const p=Bun.spawn([shell,"-lic",`echo ${tag}; /usr/bin/printenv PATH; echo ${tag}`],{
      stdin:"ignore",stdout:"pipe",stderr:"ignore",signal,killSignal:"SIGKILL",
    });
    const out=p.stdout.text();
    const value=await Promise.race([out.then(s=>s.split(tag)[1]?.trim()),
      new Promise<void>(resolve=>{timer=setTimeout(()=>{p.kill("SIGKILL");resolve()},3000)})]);
    if(value && !/[\n\0]/.test(value))return value;
  }catch{ /* 登录脚本不可用时仍能找到常见安装位置。 */ }
  finally{clearTimeout(timer)}
  return path;
}
