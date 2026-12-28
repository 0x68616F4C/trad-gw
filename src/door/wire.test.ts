import { test, expect } from "bun:test";
import { lines, outbox } from "./wire";
test("短写后阻塞十万次，排队的只有最新快照，读回不破坏中文", () => {
  const got: unknown[] = [];
  const read = lines(1024,x=>got.push(x));
  let left = 10;
  const q = outbox(b=>{
    const part=b.subarray(0,left);
    left -= part.length;
    read(part);
    return part.length;
  },()=>{throw Error("不该断开")});
  for (let n=0;n<100000;n++) q.send({text:"中文",n},"a");
  expect(q.bytes).toBeLessThan(100);
  left=1000;
  q.drain();
  expect(got).toEqual([{text:"中文",n:0},{text:"中文",n:99999}]);
  expect(q.bytes).toBe(0);
});

test("一字节都没送出时仍允许合并，只确认真正开始写的那批",()=>{
  let writable=false, got="";
  const q=outbox(data=>{
    if (!writable) return 0;
    got+=data.toString();
    return data.length;
  },()=>{throw Error("意外断开")});
  const started:number[]=[];
  q.send({n:1},"k",()=>started.push(1));
  q.send({n:2},"k",()=>started.push(2));
  expect(started).toEqual([]);
  writable=true;
  q.drain();
  expect(started).toEqual([2]);
  expect(got).toBe('{"n":2}\n');
});

test("拒收深层 JSON 和溢出数值",()=>{
  const read=lines(1024,()=>{});
  for(const x of ["1e999","[".repeat(100)+"0"+"]".repeat(100)])
    expect(()=>read(Buffer.from('{"x":'+x+'}\n'))).toThrow();
});
