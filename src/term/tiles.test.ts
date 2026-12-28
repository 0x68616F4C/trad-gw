import { expect, test } from "bun:test";
import { readFileSync, unlinkSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { pictures } from "./picture";

function terminal(width:number) {
  const writes:string[]=[];
  let id="", output=Buffer.alloc(0), rejected=false;
  const pic=pictures(packet=>{
    writes.push(packet);
    if (!packet.includes("a=q")) {
      expect(packet).toStartWith("\x1b[?2026h");
      expect(packet).toEndWith("\x1b[?2026l");
      expect(packet.split("?2026h")).toHaveLength(2);
      expect(packet.split("?2026l")).toHaveLength(2);
    }
    for (const [,header,body] of packet.matchAll(/\x1b_G([^;]+);([^\x1b]*)\x1b\\/g)) {
      const spec=Object.fromEntries(header!.split(",").map(k=>k.split("=")));
      const {a,t,i,r,x,y,s,v}=spec;
      if (a==="d") {
        expect(i).toBe(id);
        id="";
        continue;
      }
      const bytes=Buffer.from(body!,"base64");
      const file=t==="t"?bytes.toString():undefined;
      const pixels=inflateSync(file?readFileSync(file):bytes);
      if (file) unlinkSync(file);
      if (a==="T") {
        id=i;
        output=Buffer.from(pixels);
      }
      if (a==="f") {
        expect(i).toBe(id);
        expect(r).toBe("1");
        expect(spec.X).toBe("1");
        const stride=Number(s)*4;
        expect(pixels.length).toBe(stride*Number(v));
        for(let j=0;j<Number(v);j++)
          pixels.copy(output,((Number(y)+j)*width+Number(x))*4,j*stride,(j+1)*stride);
      }
      const status=a==="f" && rejected?"EINVAL":"OK";
      queueMicrotask(()=>pic.reply("i="+i+";"+status));
    }
  });
  return {pic,writes,reject:()=>{rejected=true;},pixels:()=>output};
}

const at={row:1,col:1,cols:20,rows:6,frame:{}};

test("首帧探测后只改原图，多个矩形同次刷新，换图和重排先删除旧编号",async()=>{
  const w=211,h=117,data=randomBytes(w*h*4);
  const {pic,writes,pixels}=terminal(w);
  await pic.probe();
  await pic.show(data,w,h,at);
  expect(writes.at(-1)).toContain("a=f");
  writes.length=0;
  await pic.show(data,w,h,{...at,changes:[]});
  expect(writes).toHaveLength(0);
  const changes=[{x:0,y:0,w:105,h:45},{x:105,y:0,w:106,h:45},{x:210,y:116,w:1,h:1}];
  data.set(randomBytes(w*45*4));
  data.fill(17,data.length-4);
  await pic.show(data,w,h,{...at,changes});
  expect(writes).toHaveLength(1);
  expect(writes[0]!.match(/a=f/g)).toHaveLength(3);
  expect(pixels().equals(data)).toBe(true);
  // 多行合并后即使超过半屏，也只更新原图。
  data.fill(42,0,w*80*4);
  await pic.show(data,w,h,{...at,changes:[{x:0,y:0,w,h:80}]});
  expect(writes.at(-1)).toContain("a=f");
  expect(pixels().equals(data)).toBe(true);
  const next={...at,frame:{}};
  for(const area of [next,{...next,rows:7}]) {
    await pic.show(data,w,h,{...area,changes:[]});
    expect(writes.at(-1)).toMatch(/a=d,d=I.*a=T/);
  }
  await expect(pic.show(data,w,h,{...at,changes:[{x:w,y:0,w:1,h:1}]})).rejects.toThrow("画布");
  expect(pic.close()).toContain("d=I");
});

test("探测失败或中途拒绝改帧后退回整图",async()=>{
  for(const early of [true,false]) {
    const {pic,writes,reject,pixels}=terminal(12);
    const data=randomBytes(12*12*4);
    await pic.probe();
    if(early)reject();
    await pic.show(data,12,12,at);
    reject();
    data.fill(4,0,8);
    const area={...at,changes:[0,1].map(x=>({x,y:0,w:1,h:1}))};
    await pic.show(data,12,12,area);
    expect(writes.at(-1)).toContain("a=T");
    writes.length=0;
    await pic.show(data,12,12,area);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain("a=T");
    expect(pixels().equals(data)).toBe(true);
    pic.close();
  }
});
