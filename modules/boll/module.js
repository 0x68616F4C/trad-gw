return {
  calc({inputs:{bars},params:{length:n,multiplier}}) {
    if (!Number.isInteger(n) || n < 1 || n > 250) throw Error("length 请填 1 到 250 的整数");
    if (!Number.isFinite(multiplier) || multiplier <= 0) throw Error("multiplier 请填正数");
    const rows = [];
    for (let i=n-1; i<bars.length; i++) {
      const prices = bars.slice(i-n+1,i+1).map(x=>x.v.close);
      const mid = prices.reduce((a,b)=>a+b,0)/n;
      const delta = multiplier*Math.sqrt(prices.reduce((s,p)=>s+(p-mid)**2,0)/n);
      rows.push({at:bars[i].at,v:{mid,upper:mid+delta,lower:mid-delta}});
    }
    return rows;
  }
};
