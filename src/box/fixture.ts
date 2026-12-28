import { openBox, type Options } from "./index.ts";

const host = import.meta.dir + "/host.ts";
export const command = { exec: [process.execPath, host], reads: [host] };
export const args = { output: "x", params: {}, inputs: {}, now: 123 };
export const past = { output: "x", params: {}, from: 0, to: 1, now: 123 };
export async function run(code: string, opts: Partial<Options> = {}) {
  const box = await openBox({ ...command, ...opts });
  try {
    await box.load(code);
    return box;
  } catch (e) {
    await box.close();
    throw e;
  }
}
