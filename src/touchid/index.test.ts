import { test, expect } from "bun:test";
import { mkdtempSync, rmSync, readFileSync, statSync, writeFileSync, symlinkSync, unlinkSync } from "node:fs";
import { install, result, run } from "./helper";

test("损坏、软链接和权限", () => {
  const home = mkdtempSync("/tmp/gw-auth-");
  try {
    const path = install(home);
    const bytes = readFileSync(path);
    writeFileSync(path, "假程序");
    expect(readFileSync(install(home))).toEqual(bytes);
    unlinkSync(path);
    symlinkSync("/bin/false", path);
    expect(readFileSync(install(home))).toEqual(bytes);
    expect(statSync(home + "/bin").mode & 0o777).toBe(0o700);
  } finally { rmSync(home, { recursive: true }); }
});

test("取消、异常、被杀、超时都不能批准", async () => {
  expect(result(1)).toBe("no");
  for (const code of [2, 42, 137, null]) expect(result(code)).toBe("cannot");
  expect(await run(["/bin/sleep", "5"], "测试", 50)).toBe("cannot");
  expect(await run(["/bin/sh", "-c", "kill -9 $$"], "测试", 500)).toBe("cannot");
});

test("空输入不会发起认证，窗口文字只从标准输入传入", async () => {
  const home = mkdtempSync("/tmp/gw-empty-");
  try {
    expect(await run([install(home)], "", 1000)).toBe("cannot");
    expect(await run(["/usr/bin/grep", "-Fx", "批准测试"], "批准测试", 1000)).toBe("yes");
  } finally { rmSync(home, { recursive: true }); }
});
