export function stamp(value:number|string){
  if(typeof value==="string"&&!/^\d{13}/.test(value))return "开发版"
  const d=new Date(typeof value==="number"?value:Number(value.slice(0,13)))
  const pad=(n:number)=>String(n).padStart(2,"0")
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+" "+pad(d.getHours())+":"+pad(d.getMinutes())
}
