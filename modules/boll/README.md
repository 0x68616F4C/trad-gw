# 布林带 boll
接 bars（K 线），输出 upper、mid、lower，单位跟随输入。
中轨是 length 根收盘价均值，上下轨各相差 multiplier 倍总体标准差，默认 20 根、2 倍。
length 为 1 到 250 的整数，multiplier 为正数。按最大窗口预取 249 根，未满窗口不出点。
