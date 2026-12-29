import { drawLoadLight } from "./kit/display/load-light";
import type { Rect } from "./layout";

type Lamp = { x: number; y: number; phase: number };
type Message =
  | { pause: true }
  | { grid: OffscreenCanvas; bar: OffscreenCanvas }
  | { w: number; h: number; lamps: Lamp[] }
  | { strip: Rect; span: number };

let ctx: OffscreenCanvasRenderingContext2D,
  bar: OffscreenCanvasRenderingContext2D;
let timer: ReturnType<typeof setTimeout> | undefined;
let lamps: Lamp[],
  span = 0,
  width = 0,
  height = 0;
function draw() {
  const time = performance.now();
  ctx.clearRect(0, 0, width, height);
  ctx.shadowBlur = 4.5;
  ctx.shadowColor = "#39dfff";
  ctx.fillStyle = "#b5ffff";
  for (const lamp of lamps) {
    ctx.globalAlpha = 0.5 + 0.48 * Math.cos(time * 0.00165 + lamp.phase);
    ctx.fillRect(lamp.x - 3, lamp.y - height - 1, 6, 2);
  }
  if (span) {
    const { width: w, height: h } = bar.canvas;
    bar.clearRect(0, 0, w, h);
    drawLoadLight(bar, 0, 0, w, h, span, time);
  }
  // A busy game renderer can hold up frame callbacks in both threads.
  // Sample the clock at most 25 times a second, with no catch-up work.
  timer = setTimeout(draw, 40);
}
self.onmessage = ({ data }: MessageEvent<Message>) => {
  if ("grid" in data) {
    // Prefer CPU backing for these small layers while WebGPU prepares the world.
    ctx = data.grid.getContext("2d", { willReadFrequently: true })!;
    bar = data.bar.getContext("2d", { willReadFrequently: true })!;
  } else if ("pause" in data) {
    clearTimeout(timer);
    timer = undefined;
    span = 0;
    // Drop the two backing stores. The next load supplies their sizes.
    ctx.canvas.width = bar.canvas.width = 0;
  } else if ("lamps" in data) {
    // Only the soft lights use a smaller backing store. Their coordinates
    // still match the full-size sky, including on odd-sized viewports.
    width = data.w;
    height = data.h / 2;
    ctx.canvas.width = Math.ceil(width / 2);
    ctx.canvas.height = Math.ceil(height / 2);
    ctx.scale(ctx.canvas.width / width, ctx.canvas.height / height);
    lamps = data.lamps;
    if (timer === undefined) draw();
  } else if ("strip" in data) {
    span = data.span;
    const w = Math.round(data.strip.w),
      h = Math.round(data.strip.h);
    if (bar.canvas.width !== w || bar.canvas.height !== h) {
      bar.canvas.width = w;
      bar.canvas.height = h;
      bar.beginPath();
      bar.roundRect(0, 0, w, h, h / 2);
      bar.clip();
    }
  }
};
