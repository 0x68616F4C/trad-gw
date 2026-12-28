import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spanMs, type Feed, type Item, type Output } from "../base";
import { kind, units } from "../kinds";
import { gatewayHome, type Result, type Found, type State } from "../door";

export const limit = 8000;
const pad = (n:number) => String(n).padStart(2,"0");
export function local(ms:number) {
  const d = new Date(ms), z = -d.getTimezoneOffset();
  if (!Number.isSafeInteger(ms) || !Number.isFinite(z)) throw Error("时间超出范围，请核对毫秒值");
  return new Date(ms + z*60000).toISOString().replace(/(\.000)?Z$/,"") +
    (z<0?"-":"+") + pad(Math.floor(Math.abs(z)/60)) + ":" + pad(Math.abs(z)%60);
}

export function parse(x:unknown) {
  const m = typeof x === "string" && /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)?$/.exec(x);
  if (m && Number.isFinite(Date.parse(x)) && new Date(m[1]!).toISOString().startsWith(m[1]!)) return Date.parse(x);
  throw Error("时间请用有效 ISO 日期和时间，如 2026-01-01T08:00+08:00");
}

export function output(f: Found, feed: Feed) {
  const gives = f.modules.find(m=>m.name===feed.module)?.manifest?.gives;
  return gives && Object.hasOwn(gives,feed.output) ? gives[feed.output] : undefined;
}

export function status(state: State, last:number|null, feed:Feed, out?:Output, known?:number, collecting=true, past=false) {
  const name = {off:"没在收",error:"出错",down:"已断线",live:collecting?"在收":"查询前没在收",filling:"正在补"}[state.is];
  const k = out && kind(out.kind);
  const width = spanMs(String(feed.params.period)) ?? 0;
  const stale = !past && k && !k.rare && last !== null && Date.now() - (known ?? last+width) > k.staleMs;
  return [name,state.why,stale?"已过期":"",last===null?"暂无数据":(past?"这段最后一条 ":k?.rare?"最后一条 ":"最新 ")+local(last)].filter(Boolean).join("，");
}

export function collection(out:Output|undefined,always:boolean) {
  if(always)return "一直收，关图后也收";
  if(!out?.live)return "";
  return "仅按需收，无人使用后会停"+(out.past===false||out.past==="recent"?"，停收期间可能补不齐":"")+"。用户明确要持续收时用 switch(on:true)";
}

export function find(f:Found, where?:string) {
  function measure(feed:Feed) {
    try { return units(feed,name=>f.modules.find(m=>m.name===name)?.manifest).unit; }
    catch { return "单位未知"; }
  }
  return [
    ...f.feeds.map(x=>{
      const out=output(f,x.feed);
      return [status(x.state,x.state.last,x.feed,out),JSON.stringify(x.feed),measure(x.feed),collection(out,x.always)].filter(Boolean).join(" ");
    }),
    f.pick ? "选区 "+f.pick.span.map(local).join(" 至 ")+" "+JSON.stringify(f.pick.feed)+"，用户问这段时，先用 mark 标上结论再回答" : "无选区",
    ...f.blocks.map(b=>"块 "+b.block+(b.here?" 可见":" 不可见")+(where && b.beside===where?" 本会话旁":"")+" "+JSON.stringify(where && b.owner===where ? b.menu : {...b.menu,title:undefined})),
    ...f.modules.map(m=>[m.name,m.live?"已上线":"未上线",m.manifest?.title,
      m.manifest?.symbols?"symbols="+JSON.stringify(m.manifest.symbols):"",
      m.manifest?.needs?"输入 "+JSON.stringify(m.manifest.needs):"",
      ...Object.entries(m.manifest?.gives??{}).map(([key,v])=>key+(v.title?"（"+v.title+"）":"")+" "+v.kind+" "+(v.unit??(m.manifest?.needs?"跟随输入":"计价"))+" params="+JSON.stringify(v.params)),
      ...m.errors].filter(Boolean).join(" ")),
    f.modules.length?"":"暂无模块",f.blocks.length?"":"暂无块",
  ].filter(Boolean).join("\n");
}

export function report(r:Result<"write">) {
  return ["第 "+r.n+" 版，"+(r.live?"已上线":"未上线"),
    ...r.checks.map(c=>(c.ok===null?"未查到":c.ok?"通过":"未过")+" "+c.what+" "+c.say)].join("\n");
}

export async function save(home: string | undefined, text: string, signal: AbortSignal) {
  const dir = join(gatewayHome(home), "tmp");
  await mkdir(dir, {recursive:true, mode:0o700});
  const file = join(dir, crypto.randomUUID() + ".txt");
  await writeFile(file, text, {flag:"wx", mode:0o600, signal});
  return file;
}

export function quote(item:Item, fields:Record<string,string>) {
  const labels = {last:"最新价",close:item.final===false?"暂收":"收盘",price:"价格",value:"值",rate:"费率"};
  for (const [key,label] of Object.entries(labels)) {
    const n=item.v[key];
    if (typeof n!=="number") continue;
    // 千位分组不改变小数，也不猜费率是不是百分数。
    const price = String(n).replace(/^-?\d+(?=\.|$)/,s=>s.replace(/\B(?=(\d{3})+(?!\d))/g,","));
    return [label,price,fields[key]].filter(Boolean).join(" ");
  }
  return "";
}

