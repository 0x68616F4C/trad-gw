export function human(e:unknown){
  return (e instanceof Error?e.message:String(e)).replace(/^(Error: )+/,"")
    .replace(/用 (find 或 draft|find|draft) /g,"在「已有行情」里")
    .replace("请先用 propose 申请","请先在「已有行情」启用模块，申请");
}
