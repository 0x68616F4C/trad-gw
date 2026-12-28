export type Baseline = () => Promise<Map<string, boolean>>;

export type Recovery = {
  title: string;
  details: string;
  state(): boolean;
  set(on: boolean): void;
};

export type Desk = {
  recovery?: Recovery;
  name: string;
  env: string[];
  open(o: { env?: Record<string,string>; argv: string[]; label: string; beside?: string; side?: "right" | "below" }): Promise<string>;
  close(where: string): Promise<void>;
  front(where: string): Promise<void>;
  watch(f: (where: string, here: boolean, visible: boolean) => void, baseline?: Baseline): () => void;
  badge(where: string, s: "blocked" | "none", msg?: string): Promise<void>;
  here(env: Record<string, string | undefined>): string | null;
};

export { fakeDesk } from "./fake";
export { rexDesk, positionEnv } from "./rex";
