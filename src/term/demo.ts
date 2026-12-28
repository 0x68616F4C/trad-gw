import { createCanvas } from "@napi-rs/canvas";
import { openTerm } from "./index";

const term = await openTerm();
let { w, h } = term.size();
let x = Math.floor(w / 2), y = Math.floor(h / 2);
let canvas = createCanvas(w, h);
let running = true;
term.on("close", () => {
  running = false;
});
term.on("key", (key) => {
  if (key === "q") term.close();
});
term.on("mouse", (pos) => {
  x = pos.x;
  y = pos.y;
});

function draw(t: number, fps: string) {
  const size = term.size();
  if (w !== size.w || h !== size.h) {
    w = size.w;
    h = size.h;
    canvas = createCanvas(w, h);
    x = Math.min(x, w - 1);
    y = Math.min(y, h - 1);
  }
  const ctx = canvas.getContext("2d");
  const dark = term.look().dark;
  const ink = dark ? "#e4f3ff" : "#132b40";
  const accent = dark ? "#49e0be" : "#007864";
  ctx.fillStyle = dark ? "#101b2b" : "#f5f9fc";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = dark ? "#203047" : "#d9e6ee";
  for (let i = 0; i < w; i += 64) ctx.fillRect(i, 0, 1, h);
  for (let j = 0; j < h; j += 64) ctx.fillRect(0, j, w, 1);
  ctx.beginPath();
  for (let i = 0; i <= w; i++) {
    const phase = i * 10 / w + t / 920;
    const value = Math.sin(phase) + 0.32 * Math.cos(3 * phase + t / 1200);
    ctx.lineTo(i, h * (0.54 + 0.19 * value));
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  const fade = ctx.createLinearGradient(0, 0, 0, h);
  fade.addColorStop(0, accent + "88");
  fade.addColorStop(1, accent + "00");
  ctx.fillStyle = fade;
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.fillRect(x, 0, 1, h);
  ctx.fillRect(0, y, w, 1);
  ctx.beginPath();
  ctx.arc(x, y, 4, 0, 2 * Math.PI);
  ctx.fill();
  ctx.font = "bold 16px Menlo";
  ctx.fillText(`X ${x}   Y ${y}    ${fps} FPS    q 退出`, 16, 28, Math.max(1, w - 32));
  return canvas.data();
}

try {
  let last = performance.now(), frames = 0, fps = "–";
  while (running) {
    const t = performance.now();
    if (t - last >= 1000) {
      fps = (frames * 1000 / (t - last)).toFixed(1);
      last = t;
      frames = 0;
    }
    await term.picture(draw(t, fps), w, h);
    frames++;
    await Bun.sleep(Math.max(1, 100 - (performance.now() - t)));
  }
} finally {
  term.close();
}
