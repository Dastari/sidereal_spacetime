/** The machine windows on local stock, for pictures and clips: no sign-in or server.
 *
 * ?machine=small-smelter | medium-smelter | ...  or  ?state=full-line | power | ...
 * &art      pictures from MACHINE_ART (see vite.config.ts)
 * &touch    a finger was used last     &still   reduced motion
 * &clock    time moves only through review.step(ms)
 */
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { createMachineBench } from "../../packages/canvas-ui/src/machines/samples";
import {
  createMachineDemo,
  stateSample,
} from "../../packages/canvas-ui/src/machines/gallery";
import {
  createMachineWindow,
  machineWindowSize,
} from "../../packages/canvas-ui/src/machines/machine-window";
import type { MachineArt } from "../../packages/canvas-ui/src/machines/parts";
import {
  MACHINE_BENCHES,
  type MachineBenchId,
} from "../../packages/canvas-ui/src/machines/samples";

const query = new URLSearchParams(location.search);
let clock = 10_000;
if (query.has("clock")) performance.now = () => clock;

const pictures = new Map<string, HTMLImageElement>();
const picture = (name: string) => {
  let image = pictures.get(name);
  if (!image) {
    image = new Image();
    image.src = `/art/${name}.png`;
    image.onload = () => ui.invalidate();
    pictures.set(name, image);
  }
  return image.complete && image.naturalWidth ? { image } : undefined;
};
// A clip must not show the still picture while a frame of the loop loads.
if (query.has("art") && query.has("clock"))
  for (let i = 0; i < 16; i++)
    picture(`smelter-sm-${String(i).padStart(2, "0")}`);
let frame = 0;
const art: MachineArt = query.has("art")
  ? {
      item: (id) => picture(id),
      machine: (v) =>
        (v.state === "working" && !query.has("still")
          ? picture(
              `${v.facility}-${v.size}-${String(Math.floor(performance.now() / 125) % 16).padStart(2, "0")}`,
            )
          : undefined) ?? picture(`${v.facility}-${v.size}`),
    }
  : {};

const canvas = document.createElement("canvas");
canvas.tabIndex = 0;
canvas.style.cssText =
  "position:fixed;inset:0;width:100%;height:100%;touch-action:none;outline:none";
document.body.append(canvas);
canvas.setPointerCapture = () => {};
canvas.hasPointerCapture = () => false;
const ui = new CanvasUI(canvas, undefined, { label: "Machine review" });
if (query.has("touch")) ui.pointerType = "touch";
ui.reducedMotion = () => query.has("still");

const stateId = query.get("state");
const sample = stateId ? stateSample(stateId) : undefined;
const demo = sample
  ? undefined
  : createMachineDemo(
      ui,
      (query.get("machine") ?? "small-smelter") as MachineBenchId,
      art,
    );
const machine = demo?.window ?? createMachineWindow(ui, "state", { art });
ui.draw = () => {
  frame++;
  ui.modal = true;
  const view = sample?.view ?? demo!.bench.view();
  const { w, h } = machineWindowSize(view, ui.width, ui.height);
  const r = {
    x: Math.round((ui.width - w) / 2),
    y: Math.round((ui.height - h) / 2),
    w,
    h,
  };
  const touch = ui.pointerType === "touch";
  ui.windowFrame(
    "machine",
    view.name,
    r,
    true,
    () => {},
    () => {},
    { touch },
  );
  const pad = ui.width < 900 || ui.height < 500 ? 12 : 18;
  const top = touch ? 52 : 54;
  const body = { x: r.x + pad, y: r.y + top, w: w - pad * 2, h: h - top - pad };
  if (sample)
    machine.draw(body, view, {
      ...sample.bench.actions,
      dismissRefusal: () => {},
    });
  else demo!.draw(body);
};
ui.invalidate();
addEventListener("resize", () => ui.invalidate());

const pointer = (type: string, x: number, y: number) =>
  canvas.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      pointerId: 1,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      bubbles: true,
      pointerType: query.has("touch") ? "touch" : "mouse",
    }),
  );
const find = (id: string) => {
  const hit = [...ui.hits].reverse().find((h) => h.id === id);
  if (!hit)
    throw Error(
      `No control ${id}. Present: ${ui.hits.map((h) => h.id).join(" ")}`,
    );
  const k = canvas.clientWidth / ui.width;
  return {
    x: (hit.rect.x + hit.rect.w / 2) * k,
    y: (hit.rect.y + hit.rect.h / 2) * k,
  };
};
const loaded = (image: HTMLImageElement) => image.complete;
const review = {
  ui,
  demo,
  sample,
  machine,
  benches: MACHINE_BENCHES,
  createMachineBench,
  ready: () =>
    frame > 0 &&
    document.fonts.status === "loaded" &&
    [...pictures.values()].every(loaded),
  async run(ms = 0, frames = 3) {
    for (let i = 0; i < frames; i++) {
      clock += 16;
      ui.invalidate();
      await new Promise(requestAnimationFrame);
      if (ms) await new Promise((r) => setTimeout(r, ms / frames));
    }
    await new Promise((r) => setTimeout(r, 40));
    // A new view can ask for more pictures; paint again once they are here.
    for (let i = 0; i < 40 && ![...pictures.values()].every(loaded); i++)
      await new Promise((r) => setTimeout(r, 50));
    ui.invalidate();
    await new Promise(requestAnimationFrame);
  },
  /** Move the fake clock and paint one frame. */
  async step(ms: number) {
    clock += ms;
    ui.invalidate();
    await new Promise(requestAnimationFrame);
  },
  async press(id: string) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
    pointer("pointerdown", x, y);
    pointer("pointerup", x, y);
    await this.run(0, 2);
  },
  async hover(id: string) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
    await this.run(300, 4);
  },
  async drag(from: string, to: string, drop = false) {
    const a = find(from),
      b = find(to);
    pointer("pointermove", a.x, a.y);
    pointer("pointerdown", a.x, a.y);
    for (let i = 1; i <= 6; i++) {
      pointer(
        "pointermove",
        a.x + ((b.x - a.x) * i) / 6,
        a.y + ((b.y - a.y) * i) / 6,
      );
      await this.run(0, 1);
    }
    if (drop) pointer("pointerup", b.x, b.y);
    await this.run(0, 2);
  },
  async wheel(id: string, deltaY: number) {
    const { x, y } = find(id);
    canvas.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: x,
        clientY: y,
        deltaY,
        bubbles: true,
        cancelable: true,
      }),
    );
    await this.run(200, 4);
  },
  hits: () => ui.hits.map((h) => h.id),
};
declare global {
  interface Window {
    review: typeof review;
  }
}
window.review = review;
