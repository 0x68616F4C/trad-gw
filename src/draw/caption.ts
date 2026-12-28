import type { Feed, Manifest, Output } from "../base/types";

const titles:Record<string,string>={
  annual:"年化资金费率", hours:"结算间隔", funding:"资金费率",
  openInterest:"持仓量", longShortRatio:"多空人数比", liquidation:"爆仓"
};

export function caption(f:Feed,out:Output,module?:Manifest) {
  if(out.kind==="funding@1")return "资金费率";
  const length=out.params.length;
  const period=f.params.length??(length && typeof length==="object" && "default" in length?length.default:undefined);
  if((f.output==="ma" || f.output==="ema") && period!==undefined)
    return f.output.toUpperCase()+" "+period;
  // 随附的布林带模块固定用 20 根和两倍标准差，没有可调参数。
  if(module?.name==="boll" && f.output==="boll" && module.title==="布林带") {
    const window=period??(module.needs?.bars?.before??19)+1;
    return f.output.toUpperCase()+" "+window+", "+(f.params.multiplier??2);
  }
  if(module && Object.keys(module.gives).length===1)return module.title;
  return Object.hasOwn(titles,f.output)?titles[f.output]!:f.output;
}

export function units(f:Feed,out:Output) {
  const [base,quote]=typeof f.params.symbol==="string"?f.params.symbol.split(/[-/]/):[];
  const candle=out.kind==="candle@1";
  const sizeUnit=candle?undefined:out.unit;
  const amount=sizeUnit && sizeUnit!=="币"?sizeUnit:base||sizeUnit;
  return {amount,price:candle?out.unit??quote:quote};
}

export function withUnit(label:string,unit?:string) {
  return unit?label+" ("+unit+")":label;
}
