用 write({name,manifest,code})。计算只写 needs，不联网，不用 propose。示例取收盘价：
{"name":"close","title":"收盘","about":"取收盘价","needs":{"bars":{"kind":"candle@1","before":0}},"gives":{"line":{"kind":"value@1","title":"收盘价","params":{},"try":{}}}}
code 是 JS 函数体：
return {calc({output,inputs,params,now}) {return inputs.bars.map(x=>({at:x.at,v:{value:x.v.close}}))}}
output 是本次请求的产出名，对应 gives 里的键。同一模块可以给多样产出，按 output 选择算法，只返回这一样的条目。
before 写预热条数，输入不足跳过；按 known 对齐多份输入，不用未来数据。由内核填 known。值放在算出它的那一根，不能补到更早的根上（如一目均衡表迟行线），用户要就说明画不了。title 是图例名，省略 unit 跟随输入，输入单位不一或换算后要写结果 unit（如“% / 年”）。
使用时 feed.from 按 needs 的名字填完整输入，如 {"module":"close","output":"line","params":{},"from":{"bars":{"module":"market","output":"candles","params":{"symbol":"BTC-USDT","period":"1h"}}}}。
