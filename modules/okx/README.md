# OKX 公开行情
price、candle 共用 symbol。BTC-USDT 是现货，BTC-USDT-SWAP 是永续，原名已区分市场。
candle 的 period 从 1m 到 1w，长周期用 UTC。价格和 turnover 为对应计价（USDT、USDC 或 BTC），volume 为币，永续取 volCcy。
现货 book 保留完整深度来更新前 50 档，prevSeqId 接不上就重订。trade 用 trades-all 防聚合，最多补最近 500 笔。
永续 funding 用已结算的小数费率，hours 取相邻结算时间差。最旧一条缺上次时间时省略。
openInterest 是永续当前持仓币数。longShortRatio 是多空人数比，flow 是主动买卖币数，二者默认 5m。
liquidation 每 15 秒取最近爆仓，方向指被平的仓位，价格取破产价，张数乘 ctVal 得币数。
逐笔和爆仓只能补近期，爆仓接口不保证全量。盘口、最新价和当前持仓量不补历史。
