const span = 60000;
return {
  live({params}) {
    return {url:"wss://market.test/feed",join:JSON.stringify(["+","candles",params.symbol,params.period])};
  },
  read(text) {
    const [output,symbol,at,period,[start,open,high,low,close,volume],final] = JSON.parse(text);
    return [{output,params:{symbol,period},at,known:at,final,v:{open,high,low,close,volume}}];
  },
  async history({params,from,to,now},gw) {
    const end = Math.min(to, Math.floor(now/span)*span);
    const rows = await gw.json(`https://market.test/bars?symbol=${params.symbol}&period=${params.period}&from=${from}&to=${end}`);
    return rows.map(([at,open,high,low,close,volume]) => ({
      at, known:at+span, v:{open,high,low,close,volume}
    }));
  }
};
