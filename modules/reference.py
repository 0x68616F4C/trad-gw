import json
import math
import statistics
import sys

data = json.load(sys.stdin)
ref = {}
for page in data["pages"]:
    assert page["code"] == "0", page.get("msg")
    for ts, o, h, low, c, contracts, coins, money, done in page["data"]:
        assert done == "1"
        ref[int(ts)] = dict(open=float(o), high=float(h), low=float(low),
                            close=float(c), volume=float(coins), turnover=float(money))

assert len(ref) == len(data["bars"]) == 3000
for i, row in enumerate(data["bars"]):
    t = data["from"] + 60000 * i
    assert row == dict(at=t, known=t+60000, v=ref[t]), (i, row, ref[t])
print("3000 根逐字段一致")

prices = [ref[t]["close"] for t in sorted(ref)]
avg = statistics.mean(prices[:20])
ema = [dict(value=avg)]
bands = []
for i in range(20, len(prices)+1):
    window = prices[i-20:i]
    mid, spread = statistics.mean(window), 2*statistics.pstdev(window)
    bands.append(dict(mid=mid, upper=mid+spread, lower=mid-spread))
    if i > 20:
        avg = (19*avg + 2*prices[i-1])/21
        ema.append(dict(value=avg))

for name, expected in [("boll", bands), ("ema", ema)]:
    assert len(expected) == len(data[name])
    errors = []
    for i, (row, values) in enumerate(zip(data[name], expected)):
        assert row["at"] == data["to"] - (len(expected)-i)*60000
        for field, value in values.items():
            actual = row["v"][field]
            assert math.isclose(actual, value, rel_tol=1e-6), (i, field, actual, value)
            errors.append(abs(actual-value)/(abs(value) or 1))
    print(name, len(expected), "点，最大相对误差", max(errors))
