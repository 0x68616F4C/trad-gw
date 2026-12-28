import { join } from "node:path";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import asset from "./approve" with { type: "file" };
import { hash } from "./hash";

export function install(home: string) {
  const dir = join(home, "bin");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.()) throw new Error("请用自己的目录作为 GW_HOME/bin");
  chmodSync(dir, 0o700);
  const path = join(dir, "approve");
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file?.isFile() && file.nlink === 1 && file.uid === info.uid &&
      (file.mode & 0o7777) === 0o700 && Bun.SHA256.hash(readFileSync(path), "hex") === hash) return path;

  const bytes = readFileSync(asset);
  if (Bun.SHA256.hash(bytes, "hex") !== hash) throw new Error("批准程序校验失败，请重新打包");
  const temp = join(dir, crypto.randomUUID());
  try {
    writeFileSync(temp, bytes, { mode: 0o700, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
  return path;
}

export function result(code: number | null) {
  return code === 0 ? "yes" : code === 1 ? "no" : "cannot";
}

export async function run(argv: string[], reason: string, ms: number) {
  const child = Bun.spawn(argv, {
    env: {}, stdin: new TextEncoder().encode(reason), stdout: "ignore", stderr: "ignore",
  });
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    child.kill("SIGKILL");
  }, ms);
  try {
    const code = await child.exited;
    return expired || child.signalCode ? "cannot" : result(code);
  } finally {
    clearTimeout(timer);
  }
}
