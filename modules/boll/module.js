return {
  calc({inputs:{bars}}) {
    const rows = [];
    for (let i=19; i<bars.length; i++) {
      const prices = bars.slice(i-19,i+1).map(x=>x.v.close);
      const mid = prices.reduce((a,b)=>a+b,0)/20;
      const delta = 2*Math.sqrt(prices.reduce((s,p)=>s+(p-mid)**2,0)/20);
      rows.push({at:bars[i].at,v:{mid,upper:mid+delta,lower:mid-delta}});
    }
    return rows;
  }
};
