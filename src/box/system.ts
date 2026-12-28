import { dirname } from "node:path";
import { dlopen, ptr } from "bun:ffi";
import { realpathSync } from "node:fs";

function mac() {
  const { symbols } = dlopen("/usr/lib/libproc.dylib", {
    proc_pid_rusage: { args: ["i32", "i32", "ptr"], returns: "i32" },
  });
  const usage = new BigUint64Array(16);
  return {
    memory(pid: number) {
      // rusage_info_v0 的 ri_phys_footprint，包含压缩掉的内存。
      return symbols.proc_pid_rusage(pid, 0, ptr(usage)) === 0 ? Number(usage[9]) : null;
    },
    command(exec: string[], reads: string[]) {
      if (!exec[0]) throw Error("请指定沙箱可执行文件的路径");
      const exe = realpathSync(exec[0]);
      const defs = ["-D", "EXE=" + exe];
      // Bun 解析入口文件需要列出所在目录，不放行相邻文件内容。
      const entry = reads.find(file => exec.includes(file));
      if (entry) defs.push("-D", "DIR=" + dirname(realpathSync(entry)));
      const files = reads.map((file, i) => {
        defs.push("-D", "F" + i + "=" + realpathSync(file));
        return `(literal (param "F${i}"))`;
      });
      const rule = `(version 1)
(deny default)
${entry ? `(allow file-read-data (literal (param "DIR")))` : ""}
(allow process-exec (literal (param "EXE")))
(allow file-read* (literal "/") (literal (param "EXE")) ${files.join(" ")}
  (subpath "/usr/lib") (subpath "/System/Library")
  (subpath "/System/Volumes/Preboot/Cryptexes") (subpath "/private/var/db/dyld")
  (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random"))
(allow sysctl-read (sysctl-name-prefix "hw."))
(allow signal (target self))`;
      return ["/usr/bin/sandbox-exec", ...defs, "-p", rule, exe, ...exec.slice(1)];
    },
  };
}

let current: ReturnType<typeof mac> | undefined;
export function system() {
  if (process.platform !== "darwin") throw Error("还不支持这个系统，请用 macOS");
  return current ??= mac();
}
