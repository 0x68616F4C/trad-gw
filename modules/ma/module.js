return {
  calc({inputs:{bars},params:{length:n}}) {
    if (!Number.isInteger(n) || n < 1 || n > 250) throw Error("length 请填 1 到 250 的整数");
    const rows = [];
    let sum = 0;
    for (let i=0; i<bars.length; i++) {
      sum += bars[i].v.close;
      if (i >= n) sum -= bars[i-n].v.close;
      if (i >= n-1) rows.push({at:bars[i].at,v:{value:sum/n}});
    }
    return rows;
  }
};
