import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { openTerm } from "./index";
import { parse } from "./input";
import { line } from "./text";

test("任意分段保留按键、回答和粘贴边界", () => {
  const bytes = Buffer.from(
    "中🙂\x1b[A\x1b[<70;23;41M\x1b[200~q\x03\x1b[A文\x1b[201~\x1b]11;rgb:abcd/0000/ffff\x1b\\\x1b[4;500;800t\x1b_Gi=2;OK\x1b\\\x1b[?997;2n",
  );
  let seed = 37;
  for (let i = 0; i <= 1000; i++) {
    const got: string[][] = [];
    const read = parse((kind, s) => got.push([kind, s]));
    for (let j = 0; j < bytes.length;) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = i ? 1 + seed % 15 : 1;
      read(bytes.subarray(j, j + n));
      j += n;
    }
    expect(got).toEqual([
      ["key", "中"],
      ["key", "🙂"],
      ["key", "\x1b[A"],
      ["csi", "<70;23;41M"],
      ["paste", "q\x03\x1b[A文"],
      ["osc", "11;rgb:abcd/0000/ffff"],
      ["csi", "4;500;800t"],
      ["image", "i=2;OK"],
      ["csi", "?997;2n"],
    ]);
  }
});

test("按字素截断、删除控制符，整行刚好放下不省略", () => {
  const plain = (s: string, n: number) => Bun.stripANSI(line(1, [{ s }], n));
  expect(plain("中，👩🏽‍💻🇨🇳", 8)).toBe("中，👩🏽‍💻🇨🇳");
  expect(plain("中，👩🏽‍💻🇨🇳", 7)).toBe("中，👩🏽‍💻…");
  expect(plain("文", 1)).toBe("…");
  expect(plain("é\r\n\x1b汉", 3)).toBe("é汉");
  expect(Bun.stripANSI(line(2, [{ s: "ABC", bold: true }, { s: "中文" }], 3))).toBe("AB…");
});

test("格坐标降级，像素模式、颜色、尺寸和注销", async () => {
  const input = new PassThrough(), output = new PassThrough();
  let sent = "";
  output.on("data", (d) => {
    sent += d;
  });
  const ready = openTerm({ input, output, env: { SSH_TTY: "tty" } });
  input.write("\x1b[4;100;200t\x1b[8;5;20t\x1b[6;20;10t\x1b]11;rgb:ffff/ffff/ffff\x07\x1b[?62c");
  const term = await ready;
  try {
    expect(term.size()).toEqual({ cols: 20, rows: 5, w: 200, h: 100, cell: { w: 10, h: 20 } });
    expect(term.look()).toMatchObject({ bg: "#ffffff", dark: false });
    const got: unknown[] = [];
    const off = term.on("mouse", (e) => got.push(e));
    input.write("\x1b[<0;2;3M\x1b[?1016;1$y\x1b[<78;14;5M");
    off();
    input.write("\x1b[<1;3;1m\x1b[?997;1n");
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ kind: "down", x: 15, y: 50 });
    expect(got[1]).toMatchObject({ kind: "wheel", x: 13, y: 4, dx: -1, shift: true, alt: true });
    expect(term.look().dark).toBe(true);
    await expect(term.picture(new Uint8Array(3), 1, 1)).rejects.toThrow();
    await term.picture(new Uint8Array(4), 1, 1);
    expect(sent).toContain("t=d");
    term.title("A\x07\nB");
    term.status("blocked", "确认");
    expect(sent).toContain("state=blocked:msg=56Gu6K6k");
  } finally {
    term.close();
    term.close();
  }
  expect(sent.split("?1049l")).toHaveLength(2);
});

test("输入断开取消启动，恢复先前的原始模式", async () => {
  const modes: boolean[] = [];
  const input = Object.assign(new PassThrough(), {
    isRaw: true,
    setRawMode(on: boolean) {
      modes.push(on);
    },
  });
  const output = new PassThrough();
  const ready = openTerm({ input, output, env: { SSH_TTY: "tty" } });
  input.end();
  await expect(ready).rejects.toThrow("输入已断开");
  expect(modes).toEqual([true, true]);
  expect(input.listenerCount("data")).toBe(0);
});

test("恢复命令逐个编码参数，用模拟令牌签名并清理", async () => {
  const input = new PassThrough(), output = new PassThrough();
  let sent = "";
  output.on("data", (d) => {
    sent += d;
  });
  const token = "dummy-token-replace-me";
  const ready = openTerm({ input, output, env: { SSH_TTY: "tty", OSC7577_TOKEN: token } });
  input.write("\x1b[?62c");
  const t = await ready;
  try {
    expect(() => t.resume(["./gw"])).toThrow();
    expect(() => t.resume(["gw", "\n"])).toThrow();
    t.resume(["gw", "甲 乙", ""]);
  } finally {
    t.close();
  }
  const records = [...sent.matchAll(/\x1b\]7577;([^\x1b]+):mac=([a-f0-9]{64})\x1b\\/g)];
  expect(records.length).toBe(2);
  expect(records[0]![1]).toEndWith("argv=Z3c=,55SyIOS5mQ==,");
  expect(records[1]![1]).toEndWith("clear=1");
  for (const [, body, mac] of records) {
    expect(mac).toBe(new Bun.CryptoHasher("sha256").update(body + ":" + token).digest("hex"));
  }
  expect(sent).not.toContain(token);
});

test("异常尺寸不应传给画布，之后仍能响应正常尺寸和输出文字",async()=>{
  const input=new PassThrough(),output=new PassThrough();
  let sent="";
  output.on("data",b=>{sent+=b});
  const ready=openTerm({input,output,env:{SSH_TTY:"test"}});
  input.write("\x1b[?62c");
  const t=await ready;
  try {
    const before=t.size();
    input.write("\x1b[4;999999;999999t\x1b[6;999999;999999t\x1b[8;999999;999999t");
    expect(t.size()).toEqual(before);
    input.write("\x1b[4;800;1000t");
    expect(t.size().w).toBe(1000);
    sent="";
    const s="行情\x1b]52;c;YQ==\x07\x9b6n\x1b[5n";
    t.title(s);t.status("blocked",s);t.text(1,[{s}]);
    expect(sent).not.toMatch(/\x1b\]52|\x9b|\x07|\x1b\[5n/);
  } finally {t.close()}
});
