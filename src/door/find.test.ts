import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { openKernel } from "../kernel";
import { openStore } from "../store";
import { connect } from "./index";
import { reply } from "./replies";

test("find 只列最近二十版，退回、停用和清除会话后立即更新", async () => {
  const home = mkdtempSync("/tmp/gw-find-");
  let time = 0;
  const store = openStore(home+"/store.db",()=>time);
  const manifest = {name:"test",title:"样本",about:"",goes:{http:[],socket:[]},
    gives:{x:{kind:"trade@1",unit:"BTC",params:{},try:{}}}};
  const feed = {module:"test",output:"x",params:{}};
  for (time=1; time<=22; time++)
    store.saveVersion({manifest,code:"return {}",author:"test",checks:[{what:"检查",ok:time!==22,say:"结果"}]});
  store.activate("test",21);
  for (const session of ["a","b","a"]) store.mark({session,feed,at:time++,text:"观察"});
  store.close();
  const kernel = openKernel({home,build:"test"});
  try {
    const client = await connect({as:"start",build:"test"},{home});
    try {
      const found = await client.call({do:"find"});
      const versions = found.modules[0]!.versions;
      expect(versions).toHaveLength(20);
      expect(versions[0]).toEqual({n:22,ok:false,at:22,live:false});
      expect(versions[1]).toEqual({n:21,ok:true,at:21,live:true});
      expect(versions.at(-1)?.n).toBe(3);
      expect(found.sessions).toEqual([{session:"a",marks:2},{session:"b",marks:1}]);
      await client.call({do:"forget",session:"a"});
      await client.call({do:"rollback",name:"test",n:20});
      const next = await client.call({do:"find"});
      expect(next.sessions).toEqual([{session:"b",marks:1}]);
      expect(next.modules[0]!.versions.filter(v=>v.live).map(v=>v.n)).toEqual([20]);
      await client.call({do:"stop",name:"test"});
      expect((await client.call({do:"find"})).modules[0]!.versions.some(v=>v.live)).toBeFalse();
    } finally { client.close(); }
  } finally {
    await kernel.close();
    rmSync(home,{recursive:true,force:true});
  }
});

test("不能信任门外传来的版本和标记数", () => {
  const module = {name:"test",n:null,live:false,errors:[],versions:[]};
  const found = {modules:[module],feeds:[],blocks:[],pick:null,sessions:[]};
  expect(()=>reply("find",{...found,sessions:[{session:"a",marks:-1}]})).toThrow();
  expect(()=>reply("find",{...found,modules:[{...module,versions:[{n:1,ok:"真",at:0,live:false}]}]})).toThrow();
});
