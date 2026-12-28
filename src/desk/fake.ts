import type { Desk } from "./index";

export function fakeDesk(): Desk & { place(id: string, here: boolean, visible?: boolean): void } {
  const children = new Map<string, Bun.Subprocess>();
  const placed = new Map<string, boolean>();
  const listeners = new Set<Parameters<Desk["watch"]>[0]>();

  function place(id: string, here: boolean, visible = here) {
    if (!children.has(id) || placed.get(id) === (here ? visible : undefined)) return;
    if (here) placed.set(id, visible);
    else placed.delete(id);
    for (const f of listeners) f(id, here, here && visible);
  }

  return {
    name: "fake",
    env: ["GW_FAKE_BLOCK"],
    place,
    async open({ argv, env }) {
      const id = "fake:" + crypto.randomUUID();
      const child = Bun.spawn(argv, {
        env: { ...process.env, ...env, GW_FAKE_BLOCK: id },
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
        for (const [id, here] of saved) {
          const visible = placed.get(id);
          if (visible !== (here ? true : undefined)) f(id, visible !== undefined, !!visible);
        }
      }).catch(() => {});
      return () => { stopped = true; listeners.delete(f); };
    },
  };
}
