type Token = "key" | "paste" | "image" | "osc" | "csi";

export function parse(emit: (kind: Token, s: string) => void) {
  const decoder = new TextDecoder("utf8", { ignoreBOM: true });
  let buf = "", paste = false, from = 0;
  let esc: Timer | undefined;
  const end = "\x1b[201~";
  return (data: Uint8Array | string) => {
    clearTimeout(esc);
    buf += typeof data === "string" ? data : decoder.decode(data, { stream: true });
    while (buf) {
      if (paste) {
        const i = buf.indexOf(end, from);
        if (i < 0) {
          from = Math.max(0, buf.length - end.length + 1);
          return;
        }
        emit("paste", buf.slice(0, i));
        buf = buf.slice(i + end.length);
        paste = false;
        from = 0;
      } else if (buf[0] !== "\x1b") {
        const s = String.fromCodePoint(buf.codePointAt(0)!);
        emit("key", s);
        buf = buf.slice(s.length);
      } else if (buf.length === 1) {
        // 单独的 Esc 和序列开头共用一个字节。
        esc = setTimeout(() => {
          buf = "";
          emit("key", "\x1b");
        }, 80);
        esc.unref();
        return;
      } else if (buf[1] === "[" || buf[1] === "O") {
        const m = /^\x1b[\[O][ -?]*[@-~]/.exec(buf);
        if (!m) {
          if (buf.length < 256 && !/[^ -?]/.test(buf.slice(2))) return;
          buf = buf.slice(2);
          continue;
        }
        const s = m[0];
        buf = buf.slice(s.length);
        if (s === "\x1b[200~") paste = true;
        else if (/^\x1b\[(?:[<?=>]|[\d;]*[tncR])/.test(s)) emit("csi", s.slice(2));
        else emit("key", s);
      } else if ("]_P^".includes(buf[1]!)) {
        const m = /\x07|\x1b\\/.exec(buf);
        if (!m) {
          if (buf.length > 8192) buf = "";
          return;
        }
        if (buf[1] === "]") emit("osc", buf.slice(2, m.index));
        if (buf.startsWith("\x1b_G")) emit("image", buf.slice(3, m.index));
        buf = buf.slice(m.index + m[0].length);
      } else {
        const n = buf[1] === "\x1b" ? 1 : buf.codePointAt(1)! > 65535 ? 3 : 2;
        emit("key", buf.slice(0, n));
        buf = buf.slice(n);
      }
    }
  };
}

export type Mouse = {
  kind: "down" | "up" | "move" | "wheel";
  x: number;
  y: number;
  button: number;
  shift: boolean;
  alt: boolean;
  dx?: number;
  dy?: number;
};

export function mouse(s: string, cell?: { w: number; h: number }): Mouse | undefined {
  const m = /^<(\d{1,3});(\d{1,7});(\d{1,7})([Mm])$/.exec(s);
  if (!m) return;
  const code = Number(m[1]), button = code & 3;
  const pos = (v: string, size?: number) =>
    Math.max(0, size ? Math.floor((Number(v) - 0.5) * size) : Number(v) - 1);
  const base = {
    x: pos(m[2]!, cell?.w),
    y: pos(m[3]!, cell?.h),
    button,
    shift: !!(code & 4),
    alt: !!(code & 8),
  };
  if (code & 64) {
    const d = button % 2 ? 1 : -1;
    return { ...base, kind: "wheel", dx: button >= 2 ? d : 0, dy: button < 2 ? d : 0 };
  }
  return { ...base, kind: m[4] === "m" ? "up" : code & 32 ? "move" : "down" };
}
