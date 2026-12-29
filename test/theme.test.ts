import {expect,test} from "bun:test"
import {dark,light} from "../src/draw/theme"
import theme from "../desktop/src/ui/theme.json"

test("桌面端和图的明暗颜色一致",()=>{
  expect(theme.cssVars).toEqual({light,dark})
})
