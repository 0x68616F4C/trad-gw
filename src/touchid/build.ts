import { join } from "node:path";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";

const dir = mkdtempSync("/tmp/gw-swift-");
try {
  const file = join(dir, "approve");
  const build = Bun.spawnSync(["/usr/bin/swiftc", "-O", "-module-cache-path", dir,
    join(import.meta.dir, "main.swift"), "-o", file], { stderr: "inherit" });
  if (!build.success) throw new Error("请检查 Swift 工具链后重新编译批准程序");
  const bytes = readFileSync(file);
  const hash = Bun.SHA256.hash(bytes, "hex");
  writeFileSync(join(import.meta.dir, "approve"), bytes, {mode: 0o700});
  writeFileSync(join(import.meta.dir, "hash.ts"), `// 由 build.ts 生成\nexport const hash = "${hash}";\n`);
} finally {
  rmSync(dir, {recursive: true});
}
