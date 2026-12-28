import type { Desk } from "./index";

export function fakeDesk(): Desk & { place(id: string, here: boolean): void } {
  const children = new Map<string, Bun.Subprocess>();
  const visible = new Set<string>();
  const listeners = new Set<Parameters<Desk["watch"]>[0]>();

  function place(id: string, here: boolean) {
    if (!children.has(id) || visible.has(id) === here) return;
    if (here) visible.add(id);
    else visible.delete(id);
    for (const f of listeners) f(id, here);
  }

  return {
    name: "fake",
    env: ["GW_FAKE_BLOCK"],
    place,
    async open({ argv }) {
      const id = "fake:" + crypto.randomUUID();
      const child = Bun.spawn(argv, {
        env: { ...process.env, GW_FAKE_BLOCK: id },
        stdio: ["ignore", "ignore", "ignore"],
      });
      children.set(id, child);
      void child.exited.then(() => {
        place(id, false);
        children.delete(id);
      });
      place(id, true);
      return id;
    },
    async close(id) {
      const child = children.get(id);
      if (!child) return;
      child.kill("SIGKILL");
      await child.exited;
    },
    async front() {},
    async badge() {},
    here(env) { return env.GW_FAKE_BLOCK || null; },
    watch(f, baseline) {
      let stopped = false;
      if (!baseline) listeners.add(f);
      else void baseline().then(saved => {
        if (stopped) return;
        listeners.add(f);
        for (const [id, here] of saved) if (visible.has(id) !== here) f(id, !here);
      }).catch(() => {});
      return () => { stopped = true; listeners.delete(f); };
    },
  };
}
