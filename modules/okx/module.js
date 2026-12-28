const bars = {"1m":"1m","3m":"3m","5m":"5m","15m":"15m","30m":"30m","1h":"1H",
  "2h":"2H","4h":"4H","6h":"6Hutc","12h":"12Hutc","1d":"1Dutc","2d":"2Dutc","1w":"1Wutc"};

function number(x) {
  if (typeof x === "string" && x.trim()) x = Number(x);
  if (!Number.isFinite(x)) throw Error("行情数字缺失，请核对接口字段和单位");
  return x;
}

function symbolFor(output, symbol) {
  const spot = /^[A-Z0-9]+-(USDT|USDC|BTC)$/.test(symbol);
  const swap = /^[A-Z0-9]+-USDT-SWAP$/.test(symbol);
  if (spot && ["price","book","trade","candle"].includes(output)) return symbol;
  if (swap && !["book","trade"].includes(output)) return symbol;
  throw Error(output + " 请用现货 BTC-USDT、ETH-USDC、ETH-BTC（盘口、逐笔）或永续 BTC-USDT-SWAP（合约统计），价格和 K 线两者都可用");
}

function width(period) {
  return parseInt(period) * {m:60000,h:3600000,d:86400000,w:604800000}[period.at(-1)];
}

function candle(row, symbol, period) {
  if (!Array.isArray(row) || !["0","1"].includes(row[8])) throw Error("请核对 K 线第九列收盘状态");
  const [at,open,high,low,close] = row.slice(0,5).map(number);
  // 线性永续的 volCcy 已乘合约面值，现货的同一列却是计价金额。
  const volume = number(row[symbol.endsWith("-SWAP") ? 6 : 5]);
  const v = {open,high,low,close,volume,turnover:number(row[7])};
  return row[8] === "1" ? {at,known:at+width(period),v} : {at,final:false,v};
}

function trade(x) {
  const at = number(x.ts);
  return {at,known:at,id:x.tradeId,v:{price:number(x.px),size:number(x.sz),side:x.side}};
}

function liquidations(groups, symbol, face) {
  const rows = [];
  const counts = new Map();
  for (const g of groups) {
    if (g.instId !== symbol) continue;
    for (const d of g.details) {
      const at = number(d.ts);
      const v = {side:d.posSide,price:number(d.bkPx),size:number(d.sz)*face};
      // 没有订单号，同毫秒同价同量的多条也要保留。
      const key = [at,v.side,v.price,v.size].join("-");
      const n = counts.get(key) ?? 0;
      counts.set(key,n+1);
      rows.push({at,known:at,id:key+"-"+n,v});
    }
  }
  return rows;
}

async function history({output,params,from,to,now},gw) {
  const {symbol,period} = params;
  const id = "instId="+symbolFor(output,symbol);
  async function get(path) {
    const r = await gw.json("https://www.okx.com/api/v5/"+path);
    if (r.code !== "0" || !Array.isArray(r.data))
      throw Error("请核对品种和请求频率："+r.code+" "+r.msg);
    return r.data;
  }
  const rows = [];
  const keep = x => {
    if (x.at >= from && x.at < to && x.final !== false && x.known <= now) rows.push(x);
  };
  if (output === "trade") {
    for (const x of await get("market/trades?"+id+"&limit=500")) keep(trade(x));
  } else if (output === "liquidation") {
    const [spec] = await get("public/instruments?instType=SWAP&"+id);
    if (spec?.instId !== symbol || spec.ctType !== "linear" || spec.ctValCcy !== symbol.split("-")[0])
      throw Error("请选以标的币计面值的 USDT 线性永续");
    const groups = await get("public/liquidation-orders?instType=SWAP&state=filled&instFamily="+symbol.slice(0,-5));
    for (const x of liquidations(groups,symbol,number(spec.ctVal))) keep(x);
  } else if (output === "openInterest") {
    for (const x of await get("public/open-interest?instType=SWAP&"+id)) {
      const at = number(x.ts);
      keep({at,known:at,v:{value:number(x.oiCcy)}});
    }
  } else if (output === "funding") {
    // 额外读前一次，不能用下一次间隔推算已经结算的那一次。
    let end = to, newer;
    while (end >= from) {
      const page = await get("public/funding-rate-history?"+id+"&limit=100&after="+end);
      if (!page.length) break;
      for (const x of page) {
        const at = number(x.fundingTime);
        if (at >= end) throw Error("结算时间没有倒退，请检查 after 游标");
        if (newer) keep({at:end,known:end,v:{rate:number(newer.realizedRate),hours:(end-at)/3600000}});
        newer = x;
        end = at;
        if (end < from) break;
      }
    }
  } else {
    const step = width(period);
    const flow = output === "flow";
    const stat = flow ? "taker-volume-contract" : "contracts/long-short-account-ratio-contract";
    let end = Math.min(to, now-step+1);
    while (end > from) {
      const market = end > now - step*1100 ? "candles" : "history-candles";
      const page = await get(output === "candle"
        ? "market/"+market+"?"+id+"&bar="+bars[period]+"&limit=300&after="+end
        : "rubik/stat/"+stat+"?"+id+"&period="+bars[period]+(flow?"&unit=0":"")+"&limit=100&end="+end);
      if (!page.length) break;
      const before = end;
      for (const row of page) {
        const at = number(row[0]);
        if (at >= before) continue;
        end = Math.min(at,end);
        if (at < from) continue;
        if (output === "candle") keep(candle(row,symbol,period));
        else keep({at,known:at+step,v:flow ? {sell:number(row[1]),buy:number(row[2])} : {value:number(row[1])}});
      }
      if (end === before) throw Error("分页没有前进，请检查时间游标");
    }
  }
  return rows.sort((a,b)=>a.at-b.at);
}

function live({output,params}) {
  const instId = symbolFor(output,params.symbol);
  const channel = {price:"tickers",book:"books",trade:"trades-all",openInterest:"open-interest",
    candle:"candle"+bars[params.period]}[output];
  const args = [{channel,instId}];
  const path = output === "candle" || output === "trade" ? "business" : "public";
  return {url:"wss://ws.okx.com/ws/v5/"+path,join:JSON.stringify({op:"subscribe",args}),
    leave:JSON.stringify({op:"unsubscribe",args}),ping:"ping"};
}

function book(mem,symbol,action,d) {
  const lost = () => {
    delete mem[symbol];
    return {lost:true};
  };
  const snap = action === "snapshot";
  const state = snap ? {asks:new Map(),bids:new Map(),seq:-1} : mem[symbol];
  if (!state || (!snap && action !== "update") || state.seq !== d.prevSeqId ||
      !Number.isSafeInteger(d.seqId) || d.seqId < 0) return lost();
  function merge(side,sign) {
    const levels = state[side];
    for (const pair of d[side]) {
      const price = number(pair[0]), size = number(pair[1]);
      if (price <= 0 || size < 0) throw Error("请重新订阅盘口");
      if (size) levels.set(price,size);
      else levels.delete(price);
    }
    return [...levels].sort((a,b)=>sign*(a[0]-b[0])).slice(0,50);
  }
  try {
    const ask = merge("asks",1), bid = merge("bids",-1);
    if (ask[0][0] <= bid[0][0]) return lost();
    state.seq = d.seqId;
    mem[symbol] = state;
    return {at:number(d.ts),v:{ask,bid}};
  } catch { return lost(); }
}

function read(text,mem) {
  if (text === "pong") return [];
  const m = JSON.parse(text);
  if (m.event === "error") throw Error("请核对订阅："+m.msg);
  if (!m.data) return [];
  const {channel,instId:symbol} = m.arg;
  const period = Object.keys(bars).find(p=>"candle"+bars[p]===channel);
  const params = {symbol};
  return m.data.map(x=>{
    if (period) return {output:"candle",params:{symbol,period},...candle(x,symbol,period)};
    if (channel === "open-interest") return {output:"openInterest",params,at:number(x.ts),v:{value:number(x.oiCcy)}};
    if (channel === "books") return {output:"book",params,...book(mem,symbol,m.action,x)};
    if (channel === "trades-all") return {output:"trade",params,...trade(x)};
    if (channel === "tickers") return {output:"price",params,at:number(x.ts),
      v:{last:number(x.last),bid:number(x.bidPx),ask:number(x.askPx)}};
    throw Error("请核对频道 "+channel);
  });
}
return {history,live,read};
