用 write({name,manifest,code})。只去已批准的域名。HTTP 请求用 https，长连接用 wss，两者只允许 443 端口，网址中省略端口号。清单示例（替换域名、路径和参数）：
{"name":"market","title":"行情","about":"公开行情","symbols":{"*-USDT":"USDT"},"goes":{"http":["market.example/bars*"],"socket":["stream.example"]},"gives":{"candles":{"title":"K线","kind":"candle@1","params":{"symbol":"text","period":["1h","4h","1d"]},"try":{"symbol":"BTC-USDT","period":"1h"},"live":"socket"}}}
code 是 JS 函数体，return {history,live,read}。不能 import 或 fetch。
- async history({output,params,from,to,now},gw) 返回按 at 升序的 [{at,known,v}]，只给已走完且 from ≤ at < to 的。用 await gw.json(url,{method,headers,body}) 或 gw.text，失败会抛错。按时间推进游标直到覆盖整段，短页不代表结束。
- live({output,params}) 返回 {url,join,leave,ping}，由内核连接，消息用字符串。无长连接就省略 live、read 函数，清单用 live:{"every":60000} 定时取或省略 live 只取过去。补不到历史写 past:false。只能取最近一批时写 past:"recent"，接通和重连时各取一次，不翻页。
- read(text,mem) 返回 [{output,params,at,v,final}]，忽略的消息回 []。断档回 [{output,params,lost:true}]。mem 每条连接一份，重连重置。
订阅成功也要核对推送是否够用，最新状态反复停更时可定时取完整快照，逐笔事件若推送会抽样就优先定时取更全的近期记录，遵守限频并说明覆盖范围。
at 是 UTC 起点毫秒，known 是最早可知时间。K 线按 UTC 周期对齐，走完时 known=at+周期，没走完写 final:false。
先排除 null 和空串再转数，别造零。成交量 volume 是币数，turnover 是计价金额，合约张数要换算。有价格或币数就用 symbols 按顺序拆品种（* 是币名，值是计价，如 {"*USDT":"USDT"}、{"*":"USDC"}），K 线和价格默认计价，其他写 unit（数量如“币”或“张”，费率含周期）。
