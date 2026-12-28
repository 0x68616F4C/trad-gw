import { EventEmitter } from "node:events";
import { writer } from "./output";
import { type Mouse, mouse, parse } from "./input";
import { type Area, pictures } from "./picture";
import { base64, clean, line, resume, type Run } from "./text";

type Size = { cols: number; rows: number; w: number; h: number; cell: { w: number; h: number } };
type Look = { dark: boolean; bg: string; fg: string };
type Events = { resize: [Size]; look: [Look]; key: [string]; mouse: [Mouse]; paste: [string]; close: [] };
type Options = {
  input?: NodeJS.ReadableStream & {
    readableFlowing?: boolean | null;
    setRawMode?(on: boolean): unknown;
    isRaw?: boolean;
  };
  output?: NodeJS.WritableStream & { columns?: number; rows?: number };
  env?: Record<string, string | undefined>;
};
export type Term = {
  pause(on: boolean): void;
  size(): Size;
  look(): Look;
  on<K extends keyof Events>(what: K, f: (...args: Events[K]) => void): () => void;
  picture(rgba: Uint8Array, w: number, h: number, at?: Area): Promise<void>;
  text(row: number, runs: Run[]): void;
  title(s: string): void;
  status(s: "working" | "blocked" | "idle", msg?: string): void;
  resume(argv: string[]): void;
  close(): void;
};

const colors = "\x1b]10;?\x1b\\\x1b]11;?\x1b\\";
const measure = "\x1b[14t\x1b[16t\x1b[18t";
const modes = [1003, 1006, 1016, 2004, 2031];
const set = (on: boolean) => modes.map((n) => "\x1b[?" + n + (on ? "h" : "l")).join("");

export async function openTerm(o: Options = {}): Promise<Term> {
  const input: NonNullable<Options["input"]> = o.input ?? process.stdin;
  const output: NonNullable<Options["output"]> = o.output ?? process.stdout;
  const env = o.env ?? process.env;
  const bus = new EventEmitter();
  const raw = !!input.isRaw, flowing = input.readableFlowing;
  let closed = false, pixels = false, reported = false, resumed = false, status = false;
  const fits = (x: number, y: number) => x > 0 && y > 0 && x <= 16384 && y <= 16384 && x*y <= 40e6;
  let cols = 80, rows = 24, cw = 8, ch = 16;
  function dimensions() {
    const x = output.columns || cols, y = output.rows || rows;
    if (!fits(x*cw, y*ch)) return false;
    cols = x;
    rows = y;
    return true;
  }
  dimensions();
  let w = cols * cw, h = rows * ch;
  let havePixels = false, haveCell = false;
  const size = () => ({ cols, rows, w, h, cell: { w: cw, h: ch } });
  const look = { dark: true, fg: "#ffffff", bg: "#000000" };
  const out = writer(output);
  let paused = false, partial = false, refresh = false;
  function write(s: string) {
    if (!closed && !paused) out.write(s);
  }
  const pic = pictures(write);
  let drawing = false;
  let latest: (() => void) | undefined;
  const picture: Term["picture"] = async (rgba, x, y, at) => {
    if (closed) throw Error("请重新打开终端再画图");
    if (paused) return;
    const drain = out.drain();
    if (drawing || drain) {
      // 等待期间只保留最新请求，被替代的调用立即结束。
      if (!drawing && !latest) void drain?.then(() => latest?.());
      latest?.();
      const next = Promise.withResolvers<void>();
      latest = next.resolve;
      await next.promise;
      if (closed || latest !== next.resolve) return;
      latest = undefined;
    }
    drawing = true;
    try {
      await pic.show(rgba, x, y, at ?? { row: 1, col: 1, cols, rows });
      await out.drain();
    } finally {
      drawing = false;
      latest?.();
    }
  };
  const ready = Promise.withResolvers<void>();
  const timer = setTimeout(() => ready.resolve(), 400);
  function resize() {
    if (!dimensions()) return;
    havePixels = false;
    w = cols * cw;
    h = rows * ch;
    if (paused) refresh = true;
    write(measure);
    bus.emit("resize", size());
  }
  function color(s: string) {
    const m = /^(10|11);rgb:([\da-f]{1,4})\/([\da-f]{1,4})\/([\da-f]{1,4})$/i.exec(s);
    if (!m) return;
    const rgb = m.slice(2).map((x) => Math.round(parseInt(x, 16) * 255 / (16 ** x.length - 1)));
    const hex = "#" + rgb.map((n) => n.toString(16).padStart(2, "0")).join("");
    if (m[1] === "11") {
      look.bg = hex;
      if (!reported) look.dark = rgb[0]! * 299 + rgb[1]! * 587 + rgb[2]! * 114 < 128000;
    } else look.fg = hex;
    bus.emit("look", { ...look });
  }
  const read = parse((kind, s) => {
    if (closed) return;
    if (kind === "image") return pic.reply(s);
    if (kind === "osc") return color(s);
    if (kind === "key" && s === "\x03") return interrupt();
    if (kind === "key" || kind === "paste") return bus.emit(kind, s);
    if (/^\?[0-9;]*c$/.test(s)) return ready.resolve();
    if (/^\?1016;[13]\$y$/.test(s)) pixels = true;
    if (/^\?997;[12]n$/.test(s)) {
      reported = true;
      look.dark = s.endsWith("1n");
      if (paused) refresh = true;
      write(colors);
      bus.emit("look", { ...look });
    }
    const m = /^([468]);([1-9]\d{0,5});([1-9]\d{0,5})t$/.exec(s);
    if (m) {
      const x = Number(m[3]), y = Number(m[2]);
      if (m[1] === "4" ? !fits(x,y) : m[1] === "6" ? !fits(x*cols,y*rows) : !fits(x*cw,y*ch)) return;
      if (m[1] === "4") {
        w = x;
        h = y;
        havePixels = true;
      }
      if (m[1] === "6") {
        cw = x;
        ch = y;
        haveCell = true;
      }
      if (m[1] === "8") {
        cols = x;
        rows = y;
      }
      if (!havePixels) {
        w = cols * cw;
        h = rows * ch;
      } else if (!haveCell) {
        cw = w / cols;
        ch = h / rows;
      }
      bus.emit("resize", size());
    }
    const event = mouse(s, pixels ? undefined : { w: cw, h: ch });
    if (event) bus.emit("mouse", event);
  });
  function exit(code: number) {
    close();
    const drain = out.drain();
    if (!drain) process.exit(code);
    void drain.then(() => process.exit(code));
  }
  function interrupt() { exit(130); }
  function hangup() { exit(129); }
  function terminate() { exit(143); }
  function close() {
    if (closed) return;
    clearTimeout(timer);
    ready.resolve();
    input.off("data", read).off("end", close).off("close", close);
    output.off("resize", resize);
    process.off("exit", close).off("SIGINT", interrupt).off("SIGTERM", terminate).off("SIGHUP", hangup);
    paused = false;
    const clear = resumed && env.OSC7577_TOKEN ? resume(env.OSC7577_TOKEN, []) : "";
    try {
      write(
        "\x1b[?2026l" + pic.close() + clear + (status ? "\x1b]7501;state=clear\x1b\\" : "") +
          set(false) + "\x1b[0m\x1b[?25h\x1b[?1049l",
      );
    } finally {
      closed = true;
      latest?.();
      out.close();
      input.setRawMode?.(raw);
      if (!flowing) input.pause();
      bus.emit("close");
      bus.removeAllListeners();
    }
  }
  process.once("exit", close).once("SIGINT", interrupt).once("SIGTERM", terminate).once("SIGHUP", hangup);
  try {
    input.setRawMode?.(true);
    input.on("data", read).once("end", close).once("close", close);
    input.resume();
    output.on("resize", resize);
    write("\x1b[?1049h\x1b[?25l" + set(true) + "\x1b[?1016$p\x1b[?996n" + colors + measure + "\x1b[c");
    await Promise.all([ready.promise, env.SSH_TTY || env.SSH_CONNECTION ? undefined : pic.probe()]);
    clearTimeout(timer);
    if (closed) throw Error("输入已断开，请重开终端");
  } catch (e) {
    close();
    throw e;
  }
  return {
    pause(on) {
      if (paused === on || closed) return;
      paused = on;
      if (on) {
        latest?.();
        latest = undefined;
        pic.cancel();
        partial = out.discard();
      } else {
        // 丢弃半截图包后，先结束终端仍在解析的控制串。
        if (partial) write("\x1b\\\x1b[?2026l");
        if (refresh) write(colors + measure);
        refresh = false;
      }
    },
    size,
    look: () => ({ ...look }),
    close,
    on(what, f) {
      bus.on(what, f);
      return () => {
        bus.off(what, f);
      };
    },
    picture,
    text(row, runs) {
      if (Number.isInteger(row) && row >= 1 && row <= rows) write(line(row, runs, cols));
    },
    title(s) {
      write("\x1b]2;" + clean(s) + "\x1b\\");
    },
    status(s, msg) {
      const text = clean(msg ?? "");
      if (Buffer.byteLength(text) > 2048) throw Error("请把状态缩到 2048 字节以内");
      write("\x1b]7501;state=" + s + (text ? ":msg=" + base64(text) : "") + "\x1b\\");
      status = true;
    },
    resume(argv) {
      if (!env.OSC7577_TOKEN) return;
      write(resume(env.OSC7577_TOKEN, argv));
      resumed = !!argv.length;
    },
  };
}
