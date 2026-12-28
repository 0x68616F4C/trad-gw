import type { Item, Span } from "../base/types";
import type { Theme } from "./theme";
import type { layers } from "./layers";

export type Layer = { as: keyof typeof layers; period?: number; name: string; unit: string; units?: {amount?:string;price?:string}; items: Item[]; covers: Span[] };
export type Scene = {
  w: number;
  h: number;
  ratio: number;
  theme: Theme;
  title: string;
  panes: { layers: Layer[] }[];
  view: { from: number; to: number };
  cursor?: { x: number; y: number };
  pick?: Span;
  marks: { at: number; text: string; pane?: number; layer?: number }[];
  state: { tone: "live" | "filling" | "stale" | "off"; text: string };
};
export type Rect = { x: number; y: number; w: number; h: number };
export type Layout = {
  timeAt(x: number): number;
  xOf(t: number): number;
  paneAt(y: number): number | null;
  plot: Rect;
};
export type Context = {
  fillStyle: unknown;
  strokeStyle: unknown;
  font: string;
  textAlign: string;
  textBaseline: string;
  lineWidth: number;
  lineJoin: string;
  globalAlpha: number;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  arc(x: number, y: number, r: number, a: number, b: number): void;
  fill(): void;
  stroke(): void;
  setLineDash(d: number[]): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(t: string, x: number, y: number, max?: number): void;
  measureText(t: string): { width: number };
};
export type Point = {
  at: number;
  value: number;
  low: number;
  high: number;
  final?: boolean;
  open?: number;
  end?: number;
  hours?: number;
  size?: number;
  side?: string;
};
export type Pen = {
  g: Context;
  c: Theme;
  color: string;
  x: (at: number) => number;
  y: (v: number) => number;
  step: number;
  pixel: number;
};
export type Brush = {
  name: string;
  about: string;
  kinds: string[];
  point(item: Item, turnover?: boolean): Point;
  paint(p: Pen, rows: Point[]): void;
  read(r: Point, fmt: (v: number) => string): string[];
};
export function num(r: Item, k: string) {
  const n = r.v[k];
  if (typeof n !== "number" || !Number.isFinite(n)) throw Error(`请给 ${r.at} 的 ${k} 填有限数字`);
  return n;
}
