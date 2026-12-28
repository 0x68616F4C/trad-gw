import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { base64 } from "./text";

export type Area = { col: number; row: number; cols: number; rows: number };
const end = "\x1b\\";
const start = "\x1b_G";

export function pictures(write: (s: string) => void) {
  const id = Math.floor(Math.random() * 0x7ffffffe) + 1;
  let pending: ((ok: boolean) => void) | undefined;
  let local = false, closed = false, used = false;

  function file(data: Uint8Array, head: string, probe = false) {
    const path = "/tmp/tty-graphics-protocol-" + crypto.randomUUID();
    try {
      writeFileSync(path, data, { flag: "wx", mode: 0o600 });
    } catch {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => finish(false), probe ? 300 : 1500);
      function finish(ok: boolean) {
        clearTimeout(timer);
        pending = undefined;
        const left = existsSync(path);
        if (left) {
          try {
            unlinkSync(path);
          } catch { /* 终端可能刚取走 */ }
        }
        resolve(ok && (!probe || !left));
      }
      pending = finish;
      try {
        write(head + ",t=t;" + base64(path) + end + (probe ? "" : "\x1b[?2026l"));
      } catch (e) {
        reject(e);
        finish(false);
      }
    });
  }

  return {
    async probe() {
      local = await file(deflateSync(new Uint8Array(4)), start + `a=q,i=${id + 1},f=32,s=1,v=1,o=z`, true);
    },
    reply(s: string) {
      const m = /^i=(\d+)(?:,[^;]*)?;(.*)$/.exec(s);
      if (m && Number(m[1]) === (used ? id : id + 1)) pending?.(m[2] === "OK");
    },
    async show(rgba: Uint8Array, w: number, h: number, area: Area) {
      if (closed) throw Error("请重新打开终端再画图");
      if (pending) throw Error("请等上一张图传完再画");
      const { row, col, cols, rows } = area;
      if (
        ![w, h, row, col, cols, rows].every((n) => Number.isSafeInteger(n) && n > 0) ||
        rgba.length !== w * h * 4
      ) throw Error("请填正整数尺寸和从 1 起的位置，每像素给 4 字节 RGBA");
      used = true;
      // 固定图片和位置编号，在同一次同步刷新中替换，不能先清屏。
      const head =
        `\x1b[?2026h\x1b[${row};${col}H${start}a=T,i=${id},p=1,C=1,f=32,s=${w},v=${h},c=${cols},r=${rows}`;
      const packed = deflateSync(rgba, { level: 1 });
      if (local) {
        if (await file(packed, head + ",o=z") || closed) return;
        local = false;
      }
      const data = packed.toString("base64");
      const chunks: string[] = [];
      for (let i = 0; i < data.length; i += 4096) {
        const prefix = i ? start : head + ",t=d,o=z,q=2,";
        chunks.push(prefix + "m=" + (i + 4096 < data.length ? 1 : 0) + ";" + data.slice(i, i + 4096) + end);
      }
      write(chunks.join("") + "\x1b[?2026l");
    },
    close() {
      closed = true;
      pending?.(false);
      return used ? start + `a=d,d=I,i=${id},q=2;` + end : "";
    },
  };
}
