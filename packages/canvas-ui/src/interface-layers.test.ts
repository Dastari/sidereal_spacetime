import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { changedFields, onlyReadingsDiffer } from "./flight-diagnostics-hud";
import type { GameUIState } from "./index";
import type { Rect } from "./layout";
import { CanvasUI, type CanvasSurface } from "./toolkit";

/** A canvas that knows its transform and takes every call. */
function context() {
  type M = { a: number; b: number; c: number; d: number; e: number; f: number };
  let m: M = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const kept: M[] = [];
  return {
    fillStyle: "#fff",
    globalAlpha: 1,
    lineWidth: 1,
    miterLimit: 10,
    lineJoin: "round",
    font: "10px x",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: () => void kept.push({ ...m }),
    restore: () => void (m = kept.pop() ?? m),
    setTransform: (a: number, b: number, c: number, d: number, e = 0, f = 0) =>
      void (m = { a, b, c, d, e, f }),
    translate: (x: number, y: number) =>
      void (m = { ...m, e: m.e + m.a * x, f: m.f + m.d * y }),
    getTransform: () => m,
    measureText: (text: string) => ({ width: text.length * 8 }),
    ...Object.fromEntries(
      "beginPath rect clip clearRect fillRect fillText moveTo lineTo stroke fill"
        .split(" ")
        .map((name) => [name, vi.fn()]),
    ),
  } as unknown as CanvasRenderingContext2D;
}
const W = 400,
  H = 300;
let now = 0;
beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", {
    devicePixelRatio: 2,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("document", {
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function kit() {
  const sent: { on: string; part?: Rect }[] = [];
  const layerOf = (on: string) => {
    const ctx = context();
    return {
      layer: { isEnabled: true, dispose() {} },
      texture: {
        hasAlpha: true,
        getContext: () => ctx,
        scaleTo() {},
        send: (part?: Rect) => void sent.push({ on, part }),
        dispose() {},
      },
    };
  };
  const marks = layerOf("marks");
  const surface = (() => ({
    ...layerOf("panels"),
    marks,
    stop() {},
  })) as unknown as CanvasSurface;
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: W,
      clientHeight: H,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    surface,
  );
  const frame = (ms = 100) => {
    now += ms;
    sent.length = 0;
    ui.paint();
    return [...sent];
  };
  return { ui, frame, marks };
}

test("aim marks that move are sent alone, only where they were and are", () => {
  const { ui, frame, marks } = kit();
  let at: number | undefined = 10;
  ui.marks = {
    revision: () => (at === undefined ? "" : String(at)),
    draw: () => ui.ctx.fillRect(at!, 20, 30, 10),
  };
  frame();
  expect(frame()).toEqual([]);
  at = 50;
  // Twice the pixels per unit, and one pixel of soft edge.
  expect(frame(5)).toEqual([
    { on: "marks", part: { x: 19, y: 39, w: 142, h: 22 } },
  ]);
  expect(ui.paintMetrics()).toMatchObject({
    panelPixels: 4 * W * H,
    markPixels: 4 * W * H + 142 * 22,
  });
  // Without marks the layer is only hidden. The next ones replace what was in it.
  at = undefined;
  expect(frame(5)).toEqual([]);
  expect(marks.layer.isEnabled).toBe(false);
  // Taking the last picture restores layers which were visible when the draw began.
  marks.layer.isEnabled = true;
  expect(frame()).toEqual([]);
  expect(marks.layer.isEnabled).toBe(false);
  ui.setVisible(true);
  expect(marks.layer.isEnabled).toBe(false);
  frame();
  at = 10;
  expect(frame(5)).toEqual([
    { on: "marks", part: { x: 19, y: 39, w: 142, h: 22 } },
  ]);
  expect(marks.layer.isEnabled).toBe(true);
});

test("what stays the same is painted again but not sent, whatever asked for it", () => {
  const { ui, frame } = kit();
  let at = 10,
    label = "Ready",
    menu = false;
  ui.followRevision = () => String(at);
  ui.draw = () => {
    ui.ctx.fillRect(0, 0, W, H);
    ui.ctx.fillText(label, 300, 40);
    ui.ctx.fillRect(at, 100, 20, 20);
    if (menu) ui.ctx.fillRect(200, 200, 90, 80);
  };
  const sent = () => frame().map(({ part }) => part);
  expect(sent()).toEqual([{ x: 0, y: 0, w: 2 * W, h: 2 * H }]);
  // Nothing changed, nothing sent.
  ui.invalidate();
  const painted = ui.paintMetrics();
  expect(sent()).toEqual([]);
  expect(ui.paintMetrics()).toMatchObject({
    repaints: painted.repaints + 1,
    uploadedBytes: painted.uploadedBytes,
  });
  // A tooltip on an object moved, with everything painted again.
  ui.invalidate();
  at = 20;
  expect(sent()).toEqual([{ x: 19, y: 199, w: 62, h: 42 }]);
  // Two changes far apart, one of them a menu that is new.
  ui.invalidate();
  label = "Go";
  menu = true;
  expect(sent()).toHaveLength(2);
  // Another colour in the same place.
  ui.invalidate();
  ui.ctx.fillStyle = "#f00";
  expect(sent()).toContainEqual({ x: 0, y: 0, w: 2 * W, h: 2 * H });
});

test("a changed part is painted and sent alone", () => {
  const { ui, frame } = kit();
  frame();
  const measure = vi.spyOn(ui.ctx, "measureText");
  const paint = vi.spyOn(ui.ctx, "fillText");
  ui.draw = () => ui.ctx.fillText("22 m/s", 12, 22);
  ui.invalidatePart({ x: 10, y: 20, w: 50, h: 30 });
  expect(frame()).toEqual([
    { on: "panels", part: { x: 20, y: 40, w: 100, h: 60 } },
  ]);
  expect(paint).toHaveBeenCalledWith("22 m/s", 12, 22);
  expect(measure).not.toHaveBeenCalled();
  // Outside it the picture is still the old one.
  ui.draw = () => ui.ctx.fillRect(300, 200, 10, 10);
  ui.invalidatePart({ x: 10, y: 20, w: 50, h: 30 });
  frame();
  ui.invalidate();
  expect(frame()).toEqual([
    { on: "panels", part: { x: 20, y: 40, w: 100, h: 60 } },
    { on: "panels", part: { x: 599, y: 399, w: 22, h: 22 } },
  ]);
  ui.draw = () => ui.ctx.fillText("22 m/s", 12, 22);
  ui.invalidate();
  frame();
  expect(measure).toHaveBeenCalledWith("22 m/s");
});

test("each paint is counted with what it was for, and a rest counts nothing", () => {
  const { ui, frame } = kit();
  let at = 10;
  ui.followRevision = () => String(at);
  frame();
  const before = new Map(ui.paintMetrics().causes);
  const since = () =>
    [...ui.paintMetrics().causes!]
      .map(([cause, n]) => [cause, n - (before.get(cause) ?? 0)])
      .filter(([, n]) => n);
  frame();
  expect(since()).toEqual([]);
  at = 50;
  frame();
  ui.because("vitals");
  ui.because("vitals");
  ui.invalidate();
  frame();
  ui.invalidate();
  frame();
  expect(since().sort()).toEqual([
    ["control or window", 1],
    ["labels in the world", 1],
    ["vitals", 1],
  ]);
});

test("the fields that changed are named, those of the ship each, never with a value", () => {
  const was = {
    speed: 10,
    playerName: "Somebody",
    shipHud: { shield: 5, armour: 7 },
  } as unknown as GameUIState;
  expect(changedFields(was, { ...was })).toEqual([]);
  expect(
    changedFields(was, {
      ...was,
      playerName: "Else",
      shipHud: { shield: 5, armour: 6 },
    } as unknown as GameUIState).sort(),
  ).toEqual(["playerName", "shipHud.armour"]);
});

test("a battery that runs down is seen, also when the ship does nothing else", () => {
  const at = (level: number, left: string) =>
    ({
      shipHud: {
        grid: {
          generationW: 0,
          demandW: 4000,
          brownout: false,
          battery: { source: "battery", level, left },
        },
      },
    }) as unknown as GameUIState;
  const full = at(0.8, "12 min");
  expect(changedFields(full, at(0.801, "12 min"))).toEqual([]);
  expect(changedFields(full, at(0.79, "12 min"))).toEqual(["shipHud.grid"]);
  expect(changedFields(full, at(0.8, "11 min"))).toEqual(["shipHud.grid"]);
  expect(onlyReadingsDiffer(full, at(0.79, "11 min"))).toBe(true);
});

test("speed and heading alone leave the other panels as they are", () => {
  const flying = {
    speed: 10,
    heading: 90,
    shipHud: {},
    vitals: { health: 100 },
  } as unknown as GameUIState;
  expect(onlyReadingsDiffer(flying, { ...flying, speed: 11 })).toBe(true);
  // Somebody floats on: only the marks at the edge move.
  expect(
    onlyReadingsDiffer(flying, { ...flying, floating: { x: 3, y: 4 } }),
  ).toBe(true);
  expect(
    onlyReadingsDiffer(flying, {
      ...flying,
      speed: 11,
      vitals: { health: 60 },
    } as unknown as GameUIState),
  ).toBe(false);
});

test("fuel burnt in flight changes the readings only, also in the tank of the inventory", () => {
  const at = (remainingL: number, heat: number, hot = {}) =>
    ({
      speed: 10,
      shipHud: {
        propellant: { remainingL, capacityL: 900 },
        afterburner: { active: false, locked: false, heat, ...hot },
      },
      inventory: { items: [], shipFuel: { amountL: remainingL } },
    }) as unknown as GameUIState;
  // The engines cool down without a sign on the panels.
  expect(onlyReadingsDiffer(at(800, 0.5), at(799, 0.4))).toBe(true);
  const hot = { locked: true };
  // Low fuel stands in the line of the ship too.
  const low = at(800, 0.5),
    fuel = (remainingL: number) => ({
      ...low,
      shipHud: { ...low.shipHud!, propellant: { remainingL, capacityL: 1000 } },
    });
  expect(onlyReadingsDiffer(fuel(300), fuel(299))).toBe(true);
  expect(onlyReadingsDiffer(fuel(151), fuel(149))).toBe(false);
  expect(onlyReadingsDiffer(fuel(149), fuel(148.9))).toBe(true);
  expect(onlyReadingsDiffer(at(800, 0.5, hot), at(799, 0.4, hot))).toBe(false);
  expect(
    onlyReadingsDiffer(at(800, 0.5), {
      ...at(799, 0.5),
      inventory: { items: [{}] },
    } as unknown as GameUIState),
  ).toBe(false);
});
