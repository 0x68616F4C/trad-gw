const span = 60000;
return {
  async history({params,from,to,now},gw) {
    const end = Math.min(to, Math.floor(now/span)*span);
    const rows = await gw.json(`https://market.test/bars?symbol=${params.symbol}&period=${params.period}&from=${from}&to=${end}`);
    return rows.map(([at,open,high,low,close,volume]) => ({
      at:at/1000, known:at+span, v:{open,high,low,close,volume}
    }));
  }
};
