export function human(e:unknown){
  return (e instanceof Error?e.message:String(e)).replace(/^(Error: )+/,"")
    .replace(/用 (find 或 draft|find|draft) /g,"在「已有行情」里")
    .replace("请先用 propose 申请","请先在「已有行情」启用模块，申请");
}

export function problem(detail:string){
  const reason=/许可|批准/.test(detail)?"网站未获批准，请重新申请":
    /超时|断开|连接失败/.test(detail)?"行情没接通，请检查网络后重试":
    /known|\bat\b|时间/.test(detail)?"行情时间不对，请让 AI 修正模块":
    /read|解码|解析/.test(detail)?"模块没读懂行情，请让 AI 修正读法":
    /缺少|字段/.test(detail)?"行情字段不对，请让 AI 修正模块":"模块检查出错，请让 AI 查看并修复";
  return {reason,full:reason+"。详情："+human(detail)};
}
