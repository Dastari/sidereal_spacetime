/** The machine windows on local stock, for pictures and clips: no sign-in or server.
 *
 * ?machine=small-smelter | medium-smelter | ...  or  ?state=full-line | power | ...
 * ?fac=drydock&size=xl[&by=name]   the hardest recipe of a facility, for worst cases
 * ?line=running | dry | closed | broken | power[&open=glass][&card=oxide-1][&floor]
 *           the production line, a machine of it, or the card of one before it opens
 * ?orders[=bastion-iron]  the window as the game opens it, with orders to give
 * ?page=cards | line | diagram     a page of the kit gallery
 * ?gallery=overlays/windows        a page inside the kit gallery
 * &art      pictures from MACHINE_ART (see vite.config.ts)
 * &touch    a finger was used last     &still   reduced motion
 * &clock    time moves only through review.step(ms)
 */
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { createMachineBench } from "../../packages/canvas-ui/src/machines/samples";
import {
  createLineDemo,
  createMachineDemo,
  pages,
  stateSample,
} from "../../packages/canvas-ui/src/machines/gallery";
import {
  drawMachineCard,
  MACHINE_CARD,
} from "../../packages/canvas-ui/src/machines/card";
import { createKitGallery } from "../../packages/canvas-ui/src/kit/gallery";
import { graphPage } from "../../packages/canvas-ui/src/kit/data/gallery-graph";
import {
  machineView,
  type MachineActions,
} from "../../packages/canvas-ui/src/machines/view";
import { manufacturingCatalog } from "../../packages/content/src/manufacturing";
import type { MachineSize } from "../../packages/content/src/factory";
import type { Facility } from "../../packages/content/src/industry-core";
import {
  createMachineWindow,
  machineWindowSize,
} from "../../packages/canvas-ui/src/machines/machine-window";
import type { MachineArt } from "../../packages/canvas-ui/src/machines/parts";
import {
  hardestMachine,
  MACHINE_BENCHES,
  type MachineBenchId,
} from "../../packages/canvas-ui/src/machines/samples";

import { createOrdersDemo } from "./orders";

const query = new URLSearchParams(location.search);
let clock = 10_000;
if (query.has("clock")) performance.now = () => clock;

const pictures = new Map<string, HTMLImageElement>();
const picture = (name: string) => {
  let image = pictures.get(name);
  if (!image) {
    image = new Image();
    image.src = `/art/${name.includes(".") ? name : `${name}.png`}`;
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

const stateId = query.get("state"),
  facility = query.get("fac") as Facility | null,
  lineId = query.get("line");
const hard = () => {
  const none = () => {};
  const actions: MachineActions = {
    choose: none,
    load: none,
    unload: none,
    collect: none,
    setOn: none,
    setBatches: none,
    start: none,
    pause: none,
    cancel: none,
  };
  const view = machineView(
    hardestMachine(
      manufacturingCatalog(),
      facility!,
      (query.get("size") ?? "md") as MachineSize,
      query.get("by") === "name" ? "name" : "parts",
    ),
  );
  return { view, bench: { actions } };
};
const sample = stateId ? stateSample(stateId) : facility ? hard() : undefined;
const line = lineId ? createLineDemo(ui, art, lineId) : undefined;
if (line && query.has("open")) line.show(query.get("open")!);
let card = query.get("card");
const FLOOR_FRAMES = 175;
const floorFrame = (i: number) =>
  picture(`floor/${String((i % FLOOR_FRAMES) + 1).padStart(3, "0")}.jpg`);
if (line && query.has("floor"))
  for (let i = 0; i < (query.has("clock") ? FLOOR_FRAMES : 1); i++)
    floorFrame(i);
const demo =
  sample || line
    ? undefined
    : createMachineDemo(
        ui,
        (query.get("machine") ?? "small-smelter") as MachineBenchId,
        art,
      );
const machine = demo?.window ?? createMachineWindow(ui, "state", { art });
/** The line's card, its overview, or one of its machines, over the test floor. */
function drawLine() {
  line!.advance();
  const c = ui.ctx;
  const back = query.has("floor")
    ? floorFrame(query.has("clock") ? Math.floor(performance.now() / 40) : 0)
    : undefined;
  if (back) {
    const { naturalWidth: w, naturalHeight: h } = back.image;
    const k = Math.max(ui.width / w, ui.height / h);
    c.drawImage(
      back.image,
      (ui.width - w * k) / 2,
      (ui.height - h * k) / 2,
      w * k,
      h * k,
    );
  }
  ui.modal = !card;
  if (card) {
    const stop = line!.read().stops.find((s) => s.id === card);
    if (stop?.kind !== "machine") throw Error(`No machine ${card}`);
    const w = Math.min(MACHINE_CARD.w, ui.width - 24);
    const touch = ui.pointerType === "touch";
    drawMachineCard(
      ui,
      "card",
      {
        x: Math.round((ui.width - w) / 2),
        y: Math.round(ui.height * (ui.height < 500 ? 0.62 : 0.66)),
        w,
        h: MACHINE_CARD.h,
      },
      { ...stop.view, name: stop.name },
      touch ? { art, open: () => review.open() } : { art, hint: "E" },
    );
    return;
  }
  if (back) {
    c.fillStyle = "#020817b0";
    c.fillRect(0, 0, ui.width, ui.height);
  }
  const { title, w, h } = line!.frame(ui.width, ui.height);
  const r = {
    x: Math.round((ui.width - w) / 2),
    y: Math.round((ui.height - h) / 2),
    w,
    h,
  };
  line!.draw(windowBody(title, r));
}
function windowBody(
  title: string,
  r: { x: number; y: number; w: number; h: number },
) {
  const touch = ui.pointerType === "touch";
  ui.windowFrame(
    "machine",
    title,
    r,
    true,
    () => {},
    () => {},
    { touch },
  );
  const pad = ui.width < 900 || ui.height < 500 ? 12 : 18;
  const top = touch ? 52 : 54;
  return { x: r.x + pad, y: r.y + top, w: r.w - pad * 2, h: r.h - top - pad };
}
const pageId = query.get("page");
const page = [...pages, graphPage].find((p) => p.id === pageId)?.create(ui);
const gallery = query.has("gallery")
  ? createKitGallery(ui, () => {}, { initial: query.get("gallery") ?? "" })
  : undefined;
const orders = query.has("orders")
  ? createOrdersDemo(query.get("orders")!, () =>
      query.has("clock") ? clock : Date.now(),
    )
  : undefined;
ui.draw = () => {
  frame++;
  if (orders) {
    ui.ctx.fillStyle = "#0b1a30";
    ui.ctx.fillRect(0, 0, ui.width, ui.height);
    return orders.draw(ui);
  }
  if (line) return drawLine();
  if (gallery) return gallery.draw();
  if (page) {
    ui.modal = true;
    const area = { x: 12, y: 12, w: ui.width - 24, h: ui.height - 24 };
    ui.ctx.fillStyle = "#04102a";
    ui.ctx.fillRect(0, 0, ui.width, ui.height);
    page({ area, viewport: area, reducedMotion: ui.still(), time: clock });
    return;
  }
  ui.modal = true;
  const view = sample?.view ?? demo!.bench.view();
  const { w, h } = machineWindowSize(view, ui.width, ui.height);
  const r = {
    x: Math.round((ui.width - w) / 2),
    y: Math.round((ui.height - h) / 2),
    w,
    h,
  };
  const body = windowBody(view.name, r);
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
  line,
  /** What the key on the card does in the game. */
  open() {
    line!.show(card ?? undefined);
    card = null;
    ui.invalidate();
  },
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
