const span = 60000;
return {
  async history({params,from,to,now},gw) {
    const end = Math.min(to, Math.floor(now/span)*span);
    const rows = [];
    for (let stop=end; stop>=from; stop-=100*span) {
      rows.unshift(...await gw.json(`https://market.test/bars?symbol=${params.symbol}&period=${params.period}&from=${stop-100*span}&to=${stop}`));
    }
    return rows.map(([at,open,high,low,close,volume]) => ({
      at, known:at+span, v:{open,high,low,close,volume}
    }));
  }
};
