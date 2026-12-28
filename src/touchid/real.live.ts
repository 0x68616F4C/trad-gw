import { touchId } from "./index";

if (process.env.GW_LIVE === "1") {
  console.log(await touchId({
    module: "test", title: "本机批准测试", hosts: ["example.com"],
    why: "只测试系统认证，不访问网站，也不保存许可。",
  }));
}
