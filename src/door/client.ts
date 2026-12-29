import { createConnection, type Socket } from "node:net";
import { join } from "node:path";
import type { Desk } from "../desk";
import { gatewayHome, gatewayArgv } from "./index";
import { type Hello, type Ask, type Push, type Row, type Result, type Id, id, older, opening, word } from "./protocol";
import { lines } from "./wire";
import { push, reply } from "./replies";

type Options = { path?: Promise<string>; link?(on:boolean):void; home?: string; argv?: string[]; on?(message: Push): void; desk?: Desk };
export type Client = {
  call<A extends Ask>(request: A): Promise<Result<A["do"]>>;
  readonly connected: boolean;
  readonly gone: Promise<void>;
  readonly build: string;
  close(): void;
};
type Pending = { resolve(x: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> };

export async function connect(hello: Hello, options: Options = {}): Promise<Client> {
  const home = gatewayHome(options.home);
  const desk = options.desk;
  const ready = Promise.withResolvers<Client>();
  const gone = Promise.withResolvers<void>();
  const waiting = new Map<number,Pending>();
  const uses = new Map<Id, Extract<Ask,{do:"use"}>>();
  let build = hello.build, serial = 0, closed = false, connected = false, joined = false;
  let socket: Socket, lastLaunch = -Infinity, retry: ReturnType<typeof setTimeout> | undefined;
  let unwatch: (()=>void) | undefined;
  const timeout = setTimeout(()=>{
    ready.reject(Error("3 秒内未连上内核，请检查 GW_HOME 权限和 kernel.log"));
    close();
  },3000);
  function close() {
    if (closed) return;
    closed = true;
    connected = false;
    clearTimeout(timeout);
    clearTimeout(retry);
    unwatch?.();
    socket?.destroy();
    gone.resolve();
  }
  function send(peer: Socket, data: object) {
    const line = JSON.stringify(data)+"\n";
    if (Buffer.byteLength(line)>1024**2) throw Error("请把请求拆成每行不超过 1 MB");
    peer.write(line);
  }
  const client: Client = {
    get connected() { return connected; },
    get build() { return build; },
    close, gone: gone.promise,
    async call<A extends Ask>(request: A): Promise<Result<A["do"]>> {
      const req: Ask = request;
      if (!connected) throw Error("内核连接已断开，请等重连后再试");
      const key = ++serial;
      const p = Promise.withResolvers<unknown>();
      send(socket,{...req,id:key});
      const timer = setTimeout(()=>{
        waiting.delete(key);
        p.reject(Error("内核未及时回复，请先用 find 或 draft 核实结果"));
      },65000);
      waiting.set(key,{...p,timer});
      const result = await p.promise;
      reply(req.do,result);
      if (req.do==="use") uses.set(req.sub,structuredClone(req));
      if (req.do==="drop") uses.delete(req.sub);
      if (req.do==="more") {
        const use=uses.get(req.sub);
        if (use) use.from=Math.min(use.from,req.from);
      }
      return result as Result<A["do"]>;
    },
  };

  async function command(peer: Socket, x: Row) {
    const key = id(x.id);
    try {
      if (!desk || hello.as!=="desk") throw Error("窗口服务未连接，请重开网关后再操作");
      let ok: string | true = true;
      if (x.do==="open") ok=await desk.open(opening(x));
      else if (x.do==="close") await desk.close(word(x.where,"where"));
      else if (x.do==="front") await desk.front(word(x.where,"where"));
      if (!peer.destroyed) send(peer,{id:key,ok});
    } catch (e) {
      if (!peer.destroyed) send(peer,{id:key,err:String(e)});
    }
  }
  function receive(peer: Socket, x: Row) {
    if (closed || peer!==socket) return;
    if (!connected) {
      if (typeof x.err==="string") {
        ready.reject(Error(x.err));
        close();
        return;
      }
      if (x.do!=="welcome") throw Error("内核没有确认连接，请检查网关版本后重连");
      const actual=word(x.build,"build");
      if (hello.as==="desk" && actual!==build) throw Error("窗口服务版本不同，请重开网关");
      if (actual!==build && !older(build,actual)) {
        // 已连接过的客人跟随新版本，不能把刚换好的内核换回旧版。
        if (joined) {
          build=actual;
          peer.destroy();
        } else send(peer,{do:"replace",build});
        return;
      }
      const joinedBefore=joined;
      connected = joined = true;
      build=actual;
      clearTimeout(timeout);
      lastLaunch=-Infinity;
      for (const req of uses.values()) void client.call(req).catch(e=>options.on?.({
        do:"state",sub:req.sub,state:{is:"error",last:null,why:String(e)},
      }));
      if (desk && hello.as==="desk") unwatch=desk.watch((where,here,visible)=>{
        void client.call({do:"seen",where,here,visible}).catch(()=>{});
      }, async () => {
        const saved = new Map<string, boolean>();
        for (const {where,here} of (await client.call({do:"find"})).blocks)
          if (where) saved.set(where,here);
        return saved;
      });
      if (joinedBefore) options.link?.(true);
      ready.resolve(client);
      return;
    }
    if (x.do==="restart") {
      build=word(x.build,"build");
      lastLaunch=performance.now();
      return;
    }
    if (x.do==="open" || x.do==="close" || x.do==="front") {
      if (desk) { id(x.id); void command(peer,x); return; }
    }
    if (x.do!==undefined) {
      options.on?.(push(x));
      return;
    }
    if (typeof x.id!=="number") throw Error("内核回复缺少请求编号，请检查网关版本后重连");
    const p=waiting.get(x.id);
    if (!p) return;
    waiting.delete(x.id);
    clearTimeout(p.timer);
    if ("err" in x) p.reject(Error(String(x.err)));
    else if ("ok" in x) p.resolve(x.ok);
    else p.reject(Error("内核回复缺少结果，请用 find 或 draft 核实后再试"));
  }
  function dial() {
    if (closed) return;
    let missing=false;
    const peer = socket = createConnection(join(home,"gw.sock"));
    const parse = lines(16*1024**2,x=>receive(peer,x));
    peer.once("connect",()=>{
      try { send(peer,{...hello,do:"hello",build}); } catch { peer.destroy(); }
    });
    peer.on("data",bytes=>{
      try { parse(typeof bytes==="string"?Buffer.from(bytes):bytes); } catch { peer.destroy(); }
    });
    peer.on("error",(e:NodeJS.ErrnoException)=>{
      missing=e.code==="ENOENT" || e.code==="ECONNREFUSED";
      peer.destroy();
    });
    peer.once("close",()=>{
      const lost=connected && !closed;
      connected=false;
      if (lost) options.link?.(false);
      if (lost) for (const sub of uses.keys()) {
        options.on?.({do:"state",sub,state:{is:"down",last:null,why:"网关已断开，正在重连"}});
      }
      for (const p of waiting.values()) {
        clearTimeout(p.timer);
        p.reject(Error("内核连接中断，请核实结果后再重试"));
      }
      waiting.clear();
      if (closed) return;
      if (hello.as==="desk") {
        ready.reject(Error("未连上内核，请重开网关以启动窗口服务"));
        close();
        return;
      }
      if (missing && performance.now()-lastLaunch>=600) {
        lastLaunch=performance.now();
        const argv=options.argv ?? gatewayArgv();
        try {
          const child=Bun.spawn([...argv,"kernel"],{
            stdin:options.path?"pipe":"ignore",stdout:"ignore",stderr:"ignore",detached:true,
            env:{...process.env,GW_PATH_PIPE:options.path?"1":undefined,
              GW_HOME:options.home||process.env.GW_HOME?home:undefined,GW_BUILD:build},
          });
          child.unref();
          if(options.path)void options.path.then(async path=>{
            if(child.stdin){child.stdin.write(path);await child.stdin.end()}
          }).catch(()=>{}); // 另一份内核可能已抢到锁。
        } catch { /* 启动失败时仍重试到连接超时。 */ }
      }
      retry=setTimeout(dial,40);
    });
  }
  dial();
  return ready.promise;
}
