import {colorScheme,Image} from "nsh"
import theme from "./theme.json"
const {light,dark}=theme.cssVars
const paths={
  行情:"M4 4v16h16M7 14l4-5 4 3 5-7",
  数据:"M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0M4 6v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  AI:"M10 4Q11 13 19 14Q11 15 10 22Q9 15 2 14Q9 13 10 4ZM18 2v7M14.5 5.5h7",
  通用:"M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  back:"M20 12H4m7-7-7 7 7 7",check:"M4 12l5 5L20 6",
  more:"M9 6l6 6-6 6",down:"M6 9l6 6 6-6",plus:"M12 4v16M4 12h16"
}
export function Icon(p:{name:keyof typeof paths,accent?:boolean,inverse?:boolean}){
  const color=()=> (colorScheme()==="light"?light:dark)[p.inverse?"paper":p.accent?"blue":"muted"]
  const src=()=> "data:image/svg+xml,"+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path d="${paths[p.name]}" fill="none" stroke="${color()}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`)
  return <Image src={src()} class="size-5" fadeDuration={0}/>
}
export const focus="focus-visible:outline-2 focus-visible:outline-blue focus-visible:outline-offset-2"
export const touch=focus+" hover:bg-blue/10 active:bg-blue/20 disabled:opacity-60"
