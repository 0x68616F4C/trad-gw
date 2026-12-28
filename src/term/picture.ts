import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { base64 } from "./text";

export type Area = { col: number; row: number; cols: number; rows: number; frame?: object; changes?: Rect[] };
const end = "\x1b\\";
const start = "\x1b_G";
const sync = "\x1b[?2026h", done = "\x1b[?2026l";
type Rect = { x:number; y:number; w:number; h:number };

function direct(head:string, packed:Buffer, quiet:boolean) {
  const data = packed.toString("base64");
  const chunks:string[] = [];
  for (let i=0;i<data.length;i+=4096) {
    const prefix = i ? start : head + ",t=d,o=z," + (quiet ? "q=2," : "");
    chunks.push(prefix + "m=" + (i+4096<data.length?1:0) + ";" + data.slice(i,i+4096) + end);
  }
  return chunks.join("");
}

export function pictures(write:(s:string)=>void) {
  let id=Math.floor(Math.random()*0x7ffffffe)+1;
  const erase=(image:number)=>start+`a=d,d=I,i=${image},q=2;`+end;
  let local=false, closed=false, used=false;
  let displayed=id;
  let pending: ((ok:boolean)=>void)|undefined;
  let edits:boolean|undefined;
  let old:{frame:object; key:string}|undefined;
  let scratch=Buffer.alloc(0);

  function send(packet:string,count:number,paths:string[],probe=false) {
    return new Promise<boolean>((resolve,reject)=>{
      const timer=setTimeout(()=>finish(false),probe?300:1500);
      const token=id;
      let success=true;
      function finish(ok:boolean) {
        clearTimeout(timer);
        pending=undefined;
        for (const path of paths) {
          if (!existsSync(path)) continue;
          if (probe) ok=false;
          try { unlinkSync(path); } catch { /* 终端可能刚取走 */ }
        }
        resolve(ok);
      }
      pending=ok=>{
        success &&=ok;
        if (!--count || closed || token!==id) finish(success);
      };
      try { write(packet); } catch(e) { reject(e); finish(false); }
    });
  }

  function file(head:string,data:Buffer,paths:string[]) {
    const path="/tmp/tty-graphics-protocol-"+crypto.randomUUID();
    try {
      writeFileSync(path,data,{flag:"wx",mode:0o600});
      paths.push(path);
      return head+",o=z,t=t;"+base64(path)+end;
    } catch { return ""; }
  }

  async function patch(rgba:Uint8Array,stride:number,rects:Rect[]) {
    const paths:string[]=[];
    let packet=sync;
    const source=Buffer.from(rgba.buffer,rgba.byteOffset,rgba.length);
    for(const {x,y,w,h} of rects) {
      const bytes=w*h*4;
      if (scratch.length<bytes) scratch=Buffer.allocUnsafe(Math.max(bytes,256*1024));
      let offset=(y*stride+x)*4;
      for(let j=0;j<h;j++) {
        source.copy(scratch,j*w*4,offset,offset+w*4);
        offset+=stride*4;
      }
      // r=1 只修改首帧，绝不追加动画帧。
      const head=start+`a=f,i=${id},r=1,X=1,f=32,x=${x},y=${y},s=${w},v=${h}`;
      const packed=deflateSync(scratch.subarray(0,bytes),{level:1,memLevel:6});
      packet+=(packed.length>1700 && file(head,packed,paths)) || direct(head,packed,false);
    }
    return send(packet+done,rects.length,paths);
  }

  return {
    async probe() {
      const paths:string[]=[];
      const packet=file(start+`a=q,i=${id+1},f=32,s=1,v=1`,deflateSync(new Uint8Array(4)),paths);
      local=!!packet && await send(packet,1,paths,true);
    },
    reply(s:string) {
      const m=/^i=(\d+)(?:,[^;]*)?;(.*)$/.exec(s);
      if (m && Number(m[1])===(used?id:id+1)) pending?.(m[2]==="OK");
    },
    cancel() {
      // 旧图的确认可能晚于下一张图，不能让它提前删掉新图的临时文件。
      id=id>=0x7ffffffd?1:id+2;
      old=undefined;
      pending?.(false);
    },
    async show(rgba:Uint8Array,w:number,h:number,area:Area) {
      if (closed) throw Error("请重新打开终端再画图");
      if (pending) throw Error("请等上一张图传完再画");
      const token=id;
      const {row,col,cols,rows,frame}=area;
      if (![w,h,row,col,cols,rows].every(n=>Number.isSafeInteger(n)&&n>0) || rgba.length!==w*h*4)
        throw Error("请填正整数尺寸和从 1 起的位置，每像素给 4 字节 RGBA");
      const key=[w,h,row,col,rows,cols].join();
      const reset=old && (old.key!==key || old.frame!==frame);
      const rects=area.changes;
      if (rects?.some(r=>![r.x,r.y,r.w,r.h].every(Number.isSafeInteger) ||
          r.x<0 || r.y<0 || r.w<=0 || r.h<=0 || r.x+r.w>w || r.y+r.h>h))
        throw Error("请把更新矩形限制在画布内，并使用整数像素");
      const reuse=old && !reset;
      old=frame?{frame,key}:undefined;

      if (reuse && local && edits && rects) {
        if (!rects.length) return;
        // 小图合并后可能超过半屏，仍比重传整图便宜。大图限制临时缓冲区。
        const limit=w*h<=512*1024?w*h*0.9:w*h/2;
        if (rects.length<=16 && rects.reduce((sum,r)=>sum+r.w*r.h,0)<limit) {
          if (await patch(rgba,w,rects) || closed || token!==id) return;
          edits=false;
        }
      }
      const head=sync+(reset || (used && displayed!==id)?erase(displayed):"")+`\x1b[${row};${col}H${start}a=T,i=${id},p=1,C=1,f=32,s=${w},v=${h},c=${cols},r=${rows}`;
      used=true;
      displayed=id;
      const packed=deflateSync(rgba,{level:1});
      if (local) {
        const paths:string[]=[];
        const packet=file(head,packed,paths);
        if (packet && await send(packet+done,1,paths)) {
          if (!closed && token===id && frame && edits===undefined)
            edits=await patch(rgba,w,[{x:0,y:0,w:1,h:1}]);
          return;
        }
        if (closed || token!==id) return;
        local=false;
      }
      write(direct(head,packed,true)+done);
    },
    close() {
      closed=true;
      pending?.(false);
      return used?erase(displayed):"";
    },
  };
}
