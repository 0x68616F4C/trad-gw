return {
  calc({inputs:{bars},params:{length:n}}) {
    if (!Number.isInteger(n) || n < 1 || n > 250) throw Error("length 请填 1 到 250 的整数");
    if (bars.length < n) return [];
    const alpha = 2/(n+1);
    let value = bars.slice(0,n).reduce((sum,x)=>sum+x.v.close,0)/n;
    const rows = [{at:bars[n-1].at,v:{value}}];
    for (let i=n; i<bars.length; i++) {
      value += alpha*(bars[i].v.close-value);
      rows.push({at:bars[i].at,v:{value}});
    }
    return rows;
  }
};
