import type { Feed, Manifest, Output } from "../base/types";

export function caption(f:Feed,out:Output,module?:Manifest) {
  const args=Object.entries(out.params).filter(([k])=>k!=="symbol" && k!=="period")
    .map(([k,s])=>f.params[k]??(typeof s==="object" && "default" in s?s.default:undefined))
    .filter(v=>v!==undefined);
  return [out.title??module?.title??f.output,args.join(", ")]
    .filter(Boolean).join(" ");
}

export function withUnit(label:string,unit?:string) {
  return unit?label+" ("+unit+")":label;
}
