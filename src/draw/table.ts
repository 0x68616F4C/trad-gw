import { withUnit } from "./caption";
import type { Context } from "./types";
import { begin, decimals, digitsFont, range, type List } from "./list";
import { format } from "./scale";
import { font } from "./theme";

const names:Record<string,string>={
  price:"价格",size:"数量",side:"方向",last:"最新价",bid:"买一",ask:"卖一",
  open:"开盘",high:"最高",low:"最低",close:"收盘",volume:"成交量",turnover:"成交额",
  buy:"买入量",sell:"卖出量",value:"数值",rate:"资金费率",hours:"周期（小时）",
  upper:"上轨",mid:"中轨",lower:"下轨"
};
const sides:Record<string,string>={buy:"买入",sell:"卖出",long:"多头",short:"空头"};

function clock(at:number,day:boolean,ms:boolean) {
  const t=new Date(at);
  const date=day?(t.getMonth()+1)+"/"+String(t.getDate()).padStart(2,"0")+" ":"";
  return date+t.toTimeString().slice(0,8)+(ms?"."+String(t.getMilliseconds()).padStart(3,"0"):"");
}

export function table(g:Context,s:List) {
  const {w,h,c}=begin(g,s);
  try {
    const count=Math.max(1,Math.floor((h-90)/29));
    const page=range(s,s.items.length,count);
    const end=s.items.length-page.offset;
    const rows=s.items.slice(Math.max(0,end-count),end).reverse();
    const day=!!rows.length && new Date(rows[0]!.at).toDateString()!==new Date(rows.at(-1)!.at).toDateString();
    const ms=w>=440 && rows.some(r=>r.at%1000);
    const time=rows.map(r=>clock(r.at,day,ms));
    const cols=s.fields.map(key=>{
      const values=rows.map(r=>{
        const v=r.v[key];
        if(Array.isArray(v))return v[0]?.[0];
        return key==="rate" && typeof v==="number"?Number((v*100).toPrecision(12)):v;
      });
      const digits=decimals(values.filter((v):v is number=>typeof v==="number"));
      const cells=values.map(v=>typeof v==="number"?format(v,digits)+(key==="rate"?"%":""):sides[String(v)]??"—");
      const unit=["size","volume","buy","sell"].includes(key)?s.units?.amount:
        ["price","open","close","high","low","turnover","bid","ask","last"].includes(key)?s.units?.price:undefined;
      const label=withUnit(names[key]??key,unit);
      const width=Math.max(Math.ceil(g.measureText(label).width)+1,...cells.map(v=>v.length*8));
      return {key,cells,width,label};
    });
    const timeWidth=Math.max(64,...time.map(t=>t.length*8));
    const gap=w<380?8:16;
    const available=w-32-timeWidth;
    const priority=["price","last","close","rate","value","mid","side","size","volume","buy","sell","bid","ask"];
    const required=()=>cols.reduce((sum,k)=>sum+k.width+gap,0);
    while(required()>available && cols.length>1) {
      const ranks=cols.map(k=>priority.indexOf(k.key)===-1?priority.length:priority.indexOf(k.key));
      if(cols.length===3 && required()-available<=9 && cols.some(k=>k.key==="side"))break;
      cols.splice(ranks.lastIndexOf(Math.max(...ranks)),1);
    }
    const spare=available-required();
    const free=spare/Math.max(1,cols.length);
    const step=(h-90)/count;
    g.fillStyle=c.grid;
    for(let i=5;i<count;i+=5)g.fillRect(16,82+i*step,w-32,1/s.ratio);
    g.fillStyle=c.muted;
    g.textAlign="left";
    g.fillText("时间",16,60);
    for(const [i,t] of time.entries()) {
      g.font=digitsFont;
      g.fillText(t,16,82+(i+0.5)*step);
    }
    let x=16+timeWidth;
    g.textAlign="right";
    for(const {key,label,width,cells} of cols) {
      const space=width+free;
      x+=space+gap;
      g.font=font.label;
      g.fillStyle=c.muted;
      g.fillText(label,x,60,space);
      g.font=key==="side"?font.label:digitsFont;
      for(const [i,text] of cells.entries()) {
        const side=rows[i]!.v.side;
        g.fillStyle=(key==="side" || key==="price") && side
          ? side==="buy" || side==="long"?c.up:c.down : c.ink;
        g.fillText(text,x,82+(i+0.5)*step,space);
      }
    }
    return page;
  } finally {g.restore();}
}
