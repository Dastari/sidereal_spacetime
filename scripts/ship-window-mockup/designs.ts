/** Designs for the ship window. Nothing here is part of the game.
 *
 *   /?view=today|a|b|c&tab=Systems&group=cargo&kind=tractor-projector.md&state=well|damaged|dark|fight&search=tractor
 *   &phone&scale=1.3   or   /?sheet=a|b|c|all|tabs|states|sizes
 *
 * Pictures: npx vite --config scripts/ship-window-mockup/vite.config.ts, then
 * node scripts/game-ui-review/shoot.mjs --port=5493 --out=DIR 'NAME|1920x1080|QUERY' */
import { createFlightDiagnostics } from "../../packages/canvas-ui/src/flight-diagnostics";
import { windowLooks } from "../../packages/canvas-ui/src/screens/window-looks";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { drawA } from "./a";
import { drawB } from "./b";
import { drawC, type Scene } from "./c";
import { S } from "./common";
import { loadMap } from "./map";
import { drawPhone } from "./phone";
import { frame } from "./pieces";
import { flight } from "./ship";
import { drawTab } from "./tabs";

const query = new URLSearchParams(location.search),
  canvas = document.querySelector("canvas")!;
for (const key of Object.keys(S) as (keyof typeof S)[])
  if (query.has(key)) Object.assign(S, { [key]: query.get(key) });
if (S.view === "b" && !S.kind) S.kind = "tractor-projector.md";
const picture = (src: string) =>
  new Promise<HTMLImageElement>((done, fail) => {
    const i = new Image();
    i.onload = () => done(i);
    i.onerror = fail;
    i.src = src;
  });
const ui = new CanvasUI(canvas, undefined, {
  label: "Ship window",
  scopedInput: true,
});
ui.looks = windowLooks("federation");
ui.scale = Number(query.get("scale") ?? 1);
const name = query.get("scene") ?? "whole",
  back = await picture(`/raw/c-${name}.png`),
  found = (await fetch(`/raw/c-${name}.json`).then((r) => r.json())) as Record<
    string,
    { x: number; y: number; w: number; h: number; png: string }
  >;
const masks: Scene["masks"] = {};
await Promise.all([
  loadMap(),
  document.fonts.ready,
  ...Object.entries(found).map(async ([id, m]) => {
    masks[id] = { ...m, image: await picture(m.png) };
  }),
]);
const today = createFlightDiagnostics(ui);
const telemetry = {
  hasActor: true,
  connected: true,
  status: "ready",
  eva: false,
  shipName: "Minots",
  vitals: undefined,
  flightTelemetry: { id: "ship", read: () => flight("well") },
} as never;
if (S.view === "today") {
  today.toggle(telemetry);
}
ui.draw = () => {
  const { width: w, height: h } = ui,
    wide = back.naturalWidth / back.naturalHeight > w / h,
    cw = wide ? (back.naturalHeight * w) / h : back.naturalWidth,
    ch = wide ? back.naturalHeight : (back.naturalWidth * h) / w,
    crop = {
      x: Math.min(
        back.naturalWidth - cw,
        (back.naturalWidth - cw) * Number(query.get("at") ?? 0.5),
      ),
      y: (back.naturalHeight - ch) / 2,
      w: cw,
      h: ch,
    };
  ui.dress("place", () => {
    if (query.has("phone")) return drawPhone(ui);
    if (S.view === "c") return drawC(ui, { picture: back, masks, crop });
    ui.ctx.drawImage(back, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
    if (S.view === "today") return;
    const page = frame(ui, { x: w * 0.025, y: 30, w: w * 0.95, h: h - 60 });
    if (S.tab !== "Systems") drawTab(ui, page);
    else if (S.view === "b") drawB(ui, page);
    else drawA(ui, page);
  });
  if (S.view === "today") today.draw(telemetry);
};
new ResizeObserver(() => ui.invalidate()).observe(canvas);
ui.invalidate();
const review = {
  ui,
  S,
  ready: () => true,
  settle: async (ms = 300) => {
    await new Promise((r) => setTimeout(r, ms));
    ui.invalidate();
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
  },
  click: (id: string) => {
    const hit = ui.hits.find((h) => h.id === id);
    if (!hit) return ui.hits.map((h) => h.id).join(" ");
    hit.action?.();
    ui.invalidate();
  },
};
Object.assign(window, { review });
