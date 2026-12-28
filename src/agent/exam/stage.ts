import {mkdtempSync,rmSync} from "node:fs";
import {connect,type Client,type Result} from "../../door";
import {fakeDesk} from "../../desk";
import {openStore} from "../../store";
import {openKernel} from "../../kernel";
import {openNet} from "../../net";
import type {Feed} from "../../base";
import {faults,paper,selection} from "./paper";
import {replay,tape} from "./replay";
import {sample,seed} from "./samples";
import {block,terminal} from "./start.live";
import {ask} from "../launch";

export const btc={module:"okx",output:"candle",params:{symbol:"BTC-USDT",period:"1h"}};
export const binance={module:"binance",output:"candles",params:{symbol:"BTCUSDT",period:"1h"}};
const eth={...btc,params:{symbol:"ETH-USDT",period:"4h"}};
const position=()=>"block:"+crypto.randomUUID();
const domains:Record<number,string[]>={5:["api.hyperliquid.xyz"],8:["api.alternative.me"],12:["broken.example"],
  32:["api.alternative.me"],33:["api.bybit.com","stream.bybit.com"]};

export async function stage(id:number){
  const t=tape(),mock=replay(t,id),task=paper(t,mock.url)[id]!;
  const home=mkdtempSync("/tmp/gw-talk-"),where=position(),build="dev";
  const store=openStore(home+"/store.db");
  try{seed(store,id)}finally{store.close()}
  const asks:{module:string;hosts:string[];yes:boolean}[]=[],dials:string[]=[];
  const k=openKernel({home,build,net:openNet({dial(host){dials.push(host);return mock.url}}),
    approve:async({module,hosts})=>{
      const yes=hosts.every(h=>domains[id]?.includes(h));
      asks.push({module,hosts,yes});return yes?"yes":"no";
    }});
  const clients:Client[]=[],charts=new Map<string,{close():void;done:Promise<void>}>(),errors:string[]=[];
  async function close(){
    for(const c of charts.values())c.close();
    await Promise.allSettled([...charts.values()].map(x=>x.done));
    for(const c of clients)c.close();
    await k.close();await mock.close();rmSync(home,{recursive:true,force:true});
  }
  try{
    clients.push(await connect({as:"desk",build},{home,desk:{...fakeDesk(),
      async open({argv}){
        if(argv.at(-2)!=="block")throw Error("考试只接图块");
        const w=position(),{term}=await terminal();
        term.picture=async()=>{};
        const done=block(argv.at(-1)!,build,term,w,home).catch(e=>{errors.push(String(e))});
        charts.set(w,{close:()=>term.close(),done});return w;
      },
      async close(w){charts.get(w)?.close()}
    }}));
    const c=await connect({as:"start",build,where},{home});
    clients.push(c);
    async function show(feed:Feed,peer=c){
      return peer.call({do:"show",menu:{block:"chart",title:String(feed.params.symbol),panes:[{layers:[{as:"candles",feed}]}]}});
    }
    if(id===3){
      const far=await connect({as:"start",build,where:position()},{home});
      clients.push(far);await show(eth,far);
    }
    if(id===7||id===20){
      await c.call({do:"show",menu:{block:"table",title:"BTC 永续资金费率",feed:{module:"okx",output:"funding",params:{symbol:"BTC-USDT-SWAP"}}}});
    }
    if([3,6,8,9,21,34,35].includes(id)){
      const b=await show(id===34?binance:btc);
      if(id===9||id===35){
        const ui=await connect({as:"block",block:b.block,where:b.where,build},{home});
        clients.push(ui);
        const {from,to}=selection(t);
        await ui.call({do:"pick",feed:btc,from,to});
        if(id===35)task.prompt=ask(b.block,{feed:btc,from,to});
      }
      await Bun.sleep(350);
    }
    let report:Result<"write">|undefined;
    if(faults[id]){
      for(const h of ["www.okx.com","ws.okx.com"])k.store.permit("sample",h);
      report=await k.modules.submit("user",sample(id));
    }
    const before=await c.call({do:"find"});
    return {id,t,task,mock,home,where,asks,dials,errors,k,c,close,before,report};
  }catch(e){await close();throw e}
}
export type Stage=Awaited<ReturnType<typeof stage>>;
