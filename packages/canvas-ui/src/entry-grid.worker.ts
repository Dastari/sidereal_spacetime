import { drawLoadLight } from "./kit/display/load-light";
import type { Rect } from "./layout";

type Lamp = { x: number; y: number; phase: number };
type Message =
  | { grid: OffscreenCanvas; bar: OffscreenCanvas }
  | { w: number; h: number; lamps: Lamp[] }
  | { strip: Rect; span: number };

let ctx: OffscreenCanvasRenderingContext2D,
  bar: OffscreenCanvasRenderingContext2D;
let lamps: Lamp[],
  span = 0;
function draw(time: number) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.shadowBlur = 9;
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
  requestAnimationFrame(draw);
}
self.onmessage = ({ data }: MessageEvent<Message>) => {
  if ("grid" in data) {
    ctx = data.grid.getContext("2d")!;
    bar = data.bar.getContext("2d")!;
  } else if ("lamps" in data) {
    ctx.canvas.width = data.w;
    ctx.canvas.height = Math.ceil(data.h / 2);
    if (!lamps) requestAnimationFrame(draw);
    lamps = data.lamps;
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
