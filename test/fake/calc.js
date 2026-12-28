return {
  calc({ inputs }) {
    return inputs.book.flatMap(({ at, known, v }) => {
      const ask = v.ask[0]?.[0], bid = v.bid[0]?.[0];
      if (!Number.isFinite(ask) || !Number.isFinite(bid)) return [];
      return [{ at, known, v: { value: ask - bid } }];
    });
  }
};
