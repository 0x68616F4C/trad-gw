import { expect, test } from "bun:test";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { pictures } from "./picture";

const at = { row: 2, col: 3, rows: 1, cols: 2 };
function path(s: string) {
  return Buffer.from(/t=t;([^\x1b]+)/.exec(s)![1]!, "base64").toString();
}
function ack(s: string) {
  return /i=\d+/.exec(s)![0] + ";OK";
}

test("临时文件确认后再换图，传输中关闭也删除临时文件", async () => {
  const sent: string[] = [];
  const pic = pictures((s) => sent.push(s));
  const probe = pic.probe();
  const q = sent[0]!;
  unlinkSync(path(q));
  pic.reply(ack(q));
  await probe;
  const data = randomBytes(16);
  const first = pic.show(data, 2, 2, at);
  const a = sent[1]!;
  expect(a).toContain("o=z");
  expect(inflateSync(readFileSync(path(a)))).toEqual(data);
  unlinkSync(path(a));
  pic.reply(ack(q));
  await expect(pic.show(data, 2, 2, at)).rejects.toThrow();
  pic.reply(ack(a));
  await first;
  const second = pic.show(data, 2, 2, at);
  const b = sent[2]!;
  expect(b).toStartWith("\x1b[?2026h\x1b[2;3H");
  expect(b).toEndWith("\x1b[?2026l");
  expect(b).not.toContain("a=d");
  expect(ack(a)).toBe(ack(b));
  expect(pic.close()).toContain("d=I," + ack(a).split(";")[0]);
  await second;
  expect(existsSync(path(b))).toBe(false);
  expect(sent.length).toBe(3);
});

test("超时清理探针，跨机直传按 4096 字节分包可解回原图", async () => {
  const sent: string[] = [];
  const pic = pictures((s) => sent.push(s));
  await pic.probe();
  expect(existsSync(path(sent[0]!))).toBe(false);
  const data = randomBytes(128 * 128 * 4);
  await pic.show(data, 128, 128, at);
  const parts = [...sent[1]!.matchAll(/m=([01]);([^\x1b]+)\x1b\\/g)];
  expect(parts.length).toBeGreaterThan(1);
  expect(parts.at(-1)![1]).toBe("0");
  expect(parts.slice(0, -1).every((m) => m[1] === "1" && m[2]!.length === 4096)).toBe(true);
  expect(inflateSync(Buffer.from(parts.map((m) => m[2]).join(""), "base64"))).toEqual(data);
  pic.close();
});

test("本机取图失败，重发同一帧并继续直传", async () => {
  const sent: string[] = [];
  const pic = pictures((s) => sent.push(s));
  const probe = pic.probe();
  unlinkSync(path(sent[0]!));
  pic.reply(ack(sent[0]!));
  await probe;
  const data = randomBytes(16);
  const first = pic.show(data, 2, 2, at);
  const a = sent[1]!;
  pic.reply(ack(a).replace("OK", "ENOENT"));
  await first;
  expect(existsSync(path(a))).toBe(false);
  expect(sent[2]).toContain("t=d");
  await pic.show(data, 2, 2, at);
  expect(sent[3]).toContain("t=d");
  pic.close();
});

test("切走时取消待确认的图，迟到的失败不重发，回来首帧整张发送",async()=>{
  const sent:string[]=[];
  const pic=pictures(s=>sent.push(s));
  const probe=pic.probe();
  unlinkSync(path(sent[0]!));
  pic.reply(ack(sent[0]!));
  await probe;
  const area={...at,frame:{},changes:[]};
  const first=pic.show(randomBytes(16),2,2,area);
  pic.cancel();
  pic.reply(ack(sent[1]!).replace("OK","ENOENT"));
  await first;
  expect(sent.length).toBe(2);
  expect(existsSync(path(sent[1]!))).toBeFalse();
  const next=pic.show(randomBytes(16),2,2,area);
  expect(sent[2]).toContain("a=T");
  expect(ack(sent[2]!.split("a=T")[1]!)).not.toBe(ack(sent[1]!));
  pic.reply(ack(sent[1]!));
  await Promise.resolve();
  expect(existsSync(path(sent[2]!))).toBeTrue();
  pic.close();
  await next;
});
