import { closeSync, constants, openSync, writeSync } from "node:fs";
import { dlopen, FFIType } from "bun:ffi";

// 单独打开终端，避免把父进程共用的 stdout 也改成非阻塞。
function terminal() {
  if (!process.stdout.isTTY) return 1;
  const libc = dlopen(process.platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6", {
    ttyname: { args: [FFIType.i32], returns: FFIType.cstring },
  });
  try {
    const path = String(libc.symbols.ttyname(1));
    return openSync(path, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOCTTY);
  } finally {
    libc.close();
  }
}

export function writer(output: NodeJS.WritableStream) {
  const fd = output === process.stdout ? terminal() : undefined;
  const queue: Buffer[] = [];
  let offset = 0, delay = 1, ending = false, disconnected = false;
  let wait: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  let retry:Timer|undefined;
  function pump() {
    while (queue.length) {
      const b = queue[0]!;
      let n = 0;
      try {
        n = writeSync(fd!, b, offset, b.length - offset);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EINTR") continue;
        if (code === "EIO" || code === "EPIPE" || code === "ENXIO") {
          disconnected = true;
          queue.length = 0;
          break;
        }
        if (code !== "EAGAIN" && code !== "EWOULDBLOCK") throw e;
      }
      if (!n) {
        wait ??= Promise.withResolvers<void>();
        retry = setTimeout(pump, delay);
        delay = Math.min(100, delay * 2);
        return;
      }
      delay = 1;
      offset += n;
      if (offset === b.length) {
        offset = 0;
        queue.shift();
      }
    }
    wait?.resolve();
    wait = undefined;
    if (ending && fd !== 1) closeSync(fd!);
  }
  return {
    write(s: string) {
      if (disconnected) return;
      if (fd === undefined) {
        if (!output.write(s) && !wait) {
          wait = Promise.withResolvers<void>();
          output.once("drain", () => {
            wait?.resolve();
            wait = undefined;
          });
        }
        return;
      }
      queue.push(Buffer.from(s));
      if (!wait) pump();
    },
    discard() {
      if (!queue.length) return false;
      clearTimeout(retry);
      queue.length = 0;
      const partial = offset > 0;
      offset = 0;
      delay = 1;
      wait?.resolve();
      wait = undefined;
      return partial;
    },
    drain: () => wait?.promise,
    close() {
      ending = true;
      if (!wait && fd !== undefined && fd !== 1) closeSync(fd);
    },
  };
}
