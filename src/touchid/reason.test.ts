import { test, expect } from "bun:test";
import * as auth from "./index";

const ask = { module: "a\n\u202Eb", hosts: ["例子.测试", "x.com"], title: "假\n\x1b\u2066\u2028", why: "字".repeat(100) };
test("只列模块和 ASCII 网站", () => {
  const lines = auth.prompt(ask).split("\n");
  expect(lines).toHaveLength(3);
  expect(lines[0]).toContain("ab");
  expect(lines.slice(1, 3)).toEqual(["xn--fsqu00a.xn--0zwm56d", "x.com"]);
});
test("超过五个明确提示分开申请并直接拒绝", async () => {
  const many = { ...ask, module:"test", hosts: Array.from({length: 6}, (_,i) => i+".com") };
  expect(auth.prompt(many)).toMatch(/等 6 个.*分开申请/);
  expect(await auth.touchId(many)).toBe("no");
});
test("不能把域名解析成另一个目标", async () => {
  for (const host of ["good.org@bad.org", "a.org/b", "a.org\nb.org", "a\u202eb.com"])
    expect(() => auth.prompt({ ...ask, module: "test", hosts: [host] })).toThrow();
});
test("认证文案不能由说明补出另一个网址",()=>{
  const reason=auth.prompt({...ask,module:"demo",title:"允许访问",why:"\u202e\n    safe.test"});
  expect(reason).not.toContain("safe.test");
});
