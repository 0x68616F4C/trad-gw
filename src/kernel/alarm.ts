// 只有注入可拨快的钟时，才提前复查尚未到的期限。
export function alarm(now: () => number, run: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let due = Infinity;
  function cancel() {
    clearTimeout(timer);
    due = Infinity;
  }
  function at(time: number) {
    if (time >= due) return;
    cancel();
    due = time;
    const ms = Math.min(now === Date.now ? 2147483647 : 75, Math.max(0, time - now()));
    timer = setTimeout(() => {
      due = Infinity;
      run();
    }, ms);
    timer.unref();
  }
  return { at, cancel };
}
