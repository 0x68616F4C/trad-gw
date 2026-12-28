# 布林带 boll
接 bars（USDT K 线），输出 upper、mid、lower 三条线，单位 USDT。
中轨是 20 根收盘价均值，上下轨各相差两倍总体标准差，方差的分母为 20。
当前根也在窗口内，before = 20 − 1 = 19。未满窗口不出点。
