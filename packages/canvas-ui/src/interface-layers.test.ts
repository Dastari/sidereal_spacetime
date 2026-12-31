import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createDiagnosticsUI } from "./diagnostics";
import * as phone from "./phone";
import { changedFields, changedReadings } from "./flight-diagnostics-hud";
import type { GameUIState } from "./index";
import { placeActionTip } from "./kit/overlays/action-tip";
import { createAnchorHold, createPointHold } from "./label-hold";
import { drawWorkMark, workMarkRevision } from "./talk/work-mark";
import type { Rect } from "./layout";
import { CanvasUI, type CanvasSurface } from "./toolkit";
import { inkContext as context } from "./kit/test-context";
import { touchScreen } from "./kit/test-fixture";

const W = 400,
  H = 300;
const PLATE = { helm: false, plate: true },
  BOTH = { helm: true, plate: true };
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

function kit(w = W, h = H) {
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
      clientWidth: w,
      clientHeight: h,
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
    markPixels: 62 * 22 + 142 * 22,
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

test("a mark that goes fast is only placed, and painted where it is as soon as it is slow", () => {
  const { ui, frame, marks } = kit();
  const draw = vi.fn(),
    layer = marks.layer as { placed?: { dx: number; dy: number }[] };
  let look = "80 m",
    at = [
      { x: 50, y: 50 },
      { x: 200, y: 200 },
    ];
  const move = (dx: number, dy: number) => {
    at = at.map(({ x, y }) => ({ x: x + dx, y: y + dy }));
    return frame(16).length;
  };
  const placed = () => layer.placed?.map(({ dx, dy }) => [dx, dy]);
  ui.marks = {
    revision: () => "",
    draw() {},
    moving: () =>
      at.map(({ x, y }, i) => ({
        ...{ id: `${i}`, look, x, y },
        draw: () => {
          draw(x, y);
          ui.ctx.fillRect(x - 10, y - 10, 20, 20);
        },
      })),
  };
  frame();
  draw.mockClear();
  // Whole pixels of the screen, two for each of the interface: as sharp as painted.
  expect(move(4.2, 0)).toBe(0);
  expect(placed()).toEqual([
    [8, 0],
    [8, 0],
  ]);
  expect(move(4, -3)).toBe(0);
  expect(placed()?.[0]).toEqual([16, -6]);
  expect(draw).not.toHaveBeenCalled();
  // It stops: once more at the exact place, then nothing.
  expect(move(0, 0)).toBeGreaterThan(0);
  expect(draw.mock.calls[0]).toEqual([58.2, 47]);
  expect(placed()).toBeUndefined();
  expect(move(0, 0)).toBe(0);
  // Slow, and other words: painted each time.
  expect(move(0.3, 0)).toBeGreaterThan(0);
  look = "70 m";
  expect(move(5, 0)).toBeGreaterThan(0);
  // The zoom of the browser: as many pixels as before, but every place is another one.
  Object.assign(ui.canvas, { clientWidth: W * 2, clientHeight: H * 2 });
  window.devicePixelRatio = 1;
  draw.mockClear();
  move(0, 0);
  expect(draw).toHaveBeenCalled();
  expect(placed()).toBeUndefined();
  Object.assign(ui.canvas, { clientWidth: W, clientHeight: H });
  window.devicePixelRatio = 2;
  frame();
  // Two that were painted over each other have no part of the canvas for themselves.
  at = [
    { x: 50, y: 50 },
    { x: 60, y: 55 },
  ];
  frame(16);
  frame(16);
  expect(move(5, 0)).toBeGreaterThan(0);
  // New letters or colours: what was painted before is not placed any more.
  at = [{ x: 50, y: 50 }];
  frame(16);
  ui.invalidateMarks();
  now += 50;
  expect(move(5, 0)).toBeGreaterThan(0);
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

test("opening and closing a long window leaves the unchanged HUD on the card", () => {
  const { ui, frame } = kit();
  let open = false;
  ui.draw = () => {
    if (open) {
      // The height pass uses a zero-size clip before the real window.
      ui.ctx.save();
      ui.ctx.beginPath();
      ui.ctx.rect(0, 0, 0, 0);
      ui.ctx.clip();
      ui.ctx.fillRect(0, 0, W, H);
      ui.ctx.restore();
      for (let i = 0; i < 125; i++) ui.ctx.fillRect(10, 10 + i, 30, 1);
    }
    ui.ctx.fillRect(300, 0, 100, 300);
    if (!open) ui.ctx.fillRect(10, 10, 5, 5);
  };
  frame();
  for (open of [true, false]) {
    ui.invalidate();
    expect(frame()).toEqual([
      { on: "panels", part: { x: 19, y: 19, w: 62, h: 252 } },
    ]);
  }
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

/** A plate with a number, a label beside something in the world, and a button. */
function pieces() {
  const { ui, frame } = kit(),
    shown = { speed: "22", at: 100 },
    all = vi.fn();
  ui.followRevision = () => String(shown.at);
  ui.followPieces = ["label"];
  ui.draw = () => {
    all();
    ui.ctx.fillRect(0, 0, 60, 20);
    ui.piece("speed", () => {
      ui.panels.push({ x: 10, y: 200, w: 80, h: 30 });
      ui.ctx.fillRect(10, 200, 80, 30);
      ui.ctx.fillText(shown.speed, 20, 210);
    });
    ui.piece("label", () => {
      ui.hits.push({
        id: "use",
        label: "Use",
        rect: { x: shown.at, y: 100, w: 40, h: 20 },
      } as never);
      ui.ctx.fillRect(shown.at, 100, 40, 20);
    });
    ui.ctx.fillRect(300, 200, 50, 50);
    ui.hits.push({
      id: "last",
      label: "Last",
      rect: { x: 300, y: 200, w: 50, h: 50 },
    } as never);
  };
  frame();
  all.mockClear();
  const parts = (ms?: number) => frame(ms).map(({ part }) => part!);
  return { ui, parts, shown, all };
}

test("one moving number is painted and sent alone, ten times a second at most", () => {
  const { ui, parts, shown, all } = pieces();
  const say = (speed: string) => {
    shown.speed = speed;
    ui.repaint("speed", 100);
  };
  say("23");
  const [field, ...more] = parts(100);
  expect(more).toEqual([]);
  // Its own field, not the plate it stands on.
  expect(field!.w).toBeLessThan(100);
  say("24");
  expect(parts(16)).toEqual([]);
  expect(parts(100)).toEqual([field]);
  expect(all).not.toHaveBeenCalled();
  expect(ui.paintMetrics()).toMatchObject({ repaints: 1, pieces: 2 });
  expect(ui.panels).toHaveLength(1);
  // And then nothing for a second.
  for (let i = 0; i < 60; i++) expect(parts(16)).toEqual([]);
  // The next whole picture knows what stands there.
  ui.invalidate();
  expect(parts()).toEqual([]);
  // The number changed again just before something else did: both are in the picture.
  say("25");
  ui.invalidatePart({ x: 0, y: 0, w: 60, h: 20 });
  expect(parts()).toEqual([field]);
});

test("a label goes with its object in the same picture, with its place for the pointer", () => {
  const { ui, parts, shown, all } = pieces();
  shown.at = 110;
  expect(parts(5)).toEqual([{ x: 199, y: 199, w: 102, h: 42 }]);
  expect(all).not.toHaveBeenCalled();
  expect(ui.hits.map(({ id, rect }) => [id, rect.x])).toEqual([
    ["use", 110],
    ["last", 300],
  ]);
});

test("a part that comes to stand on something else has everything painted again", () => {
  const { ui, parts, shown, all } = pieces();
  ui.draw = ((draw) => () => {
    draw();
    ui.ctx.fillRect(150, 90, 20, 40);
  })(ui.draw);
  ui.invalidate();
  parts();
  all.mockClear();
  shown.at = 140;
  expect(parts(5).length).toBeGreaterThan(0);
  expect(all).toHaveBeenCalledTimes(1);
});

test("a pointer that moves over a control paints nothing, unless something there follows it", () => {
  const { ui, parts, all } = pieces();
  const move = (x: number) =>
    (ui as unknown as { move(e: unknown): void }).move({
      ...{ clientX: x, clientY: 210, pointerType: "mouse" },
      ...{ preventDefault() {}, stopImmediatePropagation() {} },
    });
  Object.assign(ui.canvas, {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  });
  move(310);
  parts();
  expect(all).toHaveBeenCalledTimes(1);
  move(320);
  parts();
  expect(all).toHaveBeenCalledTimes(1);
  ui.draw = ((draw) => () => {
    draw();
    ui.pointerPosition();
  })(ui.draw);
  ui.invalidate();
  parts();
  move(330);
  parts();
  expect(all).toHaveBeenCalledTimes(3);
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
  expect(changedReadings(full, at(0.79, "11 min"))).toEqual(PLATE);
});

test("speed and heading alone leave the other panels as they are", () => {
  const flying = {
    speed: 10,
    heading: 90,
    shipHud: {},
    vitals: { health: 100, hitSequence: 1n },
  } as unknown as GameUIState;
  const health = (health: number, hitSequence = 1n) =>
    changedReadings(flying, {
      ...flying,
      vitals: { health, hitSequence },
    } as unknown as GameUIState);
  expect(changedReadings(flying, { ...flying, speed: 11 })).toEqual(PLATE);
  // Healing is a reading too, and only as it is written. A hit is more.
  expect(health(99)).toEqual(PLATE);
  expect(health(99.8)).toEqual({ helm: false, plate: false });
  expect(health(60, 2n)).toBeUndefined();
  // Somebody floats on: only the marks at the edge move.
  expect(
    changedReadings(flying, { ...flying, floating: { x: 3, y: 4 } }),
  ).toEqual({ helm: false, plate: false });
  expect(
    changedReadings(flying, {
      ...flying,
      speed: 11,
      shipName: "other",
    } as unknown as GameUIState),
  ).toBeUndefined();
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
  expect(changedReadings(at(800, 0.5), at(799, 0.4))).toEqual(PLATE);
  const hot = { locked: true };
  // Low fuel stands in the line of the ship too.
  const low = at(800, 0.5),
    fuel = (remainingL: number) => ({
      ...low,
      shipHud: { ...low.shipHud!, propellant: { remainingL, capacityL: 1000 } },
    });
  expect(changedReadings(fuel(300), fuel(299))).toEqual(PLATE);
  expect(changedReadings(fuel(151), fuel(149))).toEqual(BOTH);
  expect(changedReadings(fuel(149), fuel(148.9))).toEqual(PLATE);
  expect(changedReadings(at(800, 0.5, hot), at(799, 0.4, hot))).toEqual(BOTH);
  expect(
    changedReadings(at(800, 0.5), {
      ...at(799, 0.5),
      inventory: { items: [{}] },
    } as unknown as GameUIState),
  ).toBeUndefined();
});

test("followByPiece repaints only the changed piece without falling back when an optional piece is absent", () => {
  const { ui, frame } = kit();
  let labelX = 100;
  const all = vi.fn();
  ui.followByPiece = () => ({ beside: String(labelX) });
  ui.draw = () => {
    all();
    ui.ctx.fillRect(0, 0, 60, 20);
    ui.piece("beside", () => {
      ui.hits.push({
        id: "tip-use",
        label: "Use",
        rect: { x: labelX, y: 100, w: 40, h: 20 },
      } as never);
      ui.ctx.fillRect(labelX, 100, 40, 20);
    });
  };
  frame();
  all.mockClear();
  labelX = 112;
  const sent = frame(5);
  expect(sent).toEqual([
    { on: "panels", part: { x: 199, y: 199, w: 106, h: 42 } },
  ]);
  expect(all).not.toHaveBeenCalled();
  // Unchanged revision paints and uploads nothing.
  expect(frame(16)).toEqual([]);
});

test("hovering a control inside a piece repaints only that piece immediately", () => {
  const { ui, frame } = kit();
  const all = vi.fn();
  const pieceDraw = vi.fn();
  ui.draw = () => {
    all();
    ui.ctx.fillRect(0, 0, 50, 20);
    ui.piece("panel", () => {
      pieceDraw();
      const hot = ui.hover === "btn";
      ui.hits.push({
        id: "btn",
        label: "Go",
        rect: { x: 100, y: 100, w: 40, h: 20 },
      } as never);
      ui.ctx.fillStyle = hot ? "#fff" : "#888";
      ui.ctx.fillRect(100, 100, 40, 20);
    });
  };
  Object.assign(ui.canvas, {
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  });
  frame();
  all.mockClear();
  pieceDraw.mockClear();
  (ui as unknown as { move(e: unknown): void }).move({
    clientX: 110,
    clientY: 110,
    pointerType: "mouse",
    preventDefault() {},
    stopImmediatePropagation() {},
  });
  const sent = frame(5);
  expect(all).not.toHaveBeenCalled();
  expect(pieceDraw).toHaveBeenCalled();
  expect(sent).toEqual([
    { on: "panels", part: { x: 199, y: 199, w: 82, h: 42 } },
  ]);
});

test("F3 diagnostics samples at most twice a second and repaints as its own piece", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    const { ui, frame } = kit(1280, 720);
    const all = vi.fn();
    let fps = 60;
    const sample = vi.fn(() => ({
      fps: fps++,
      frameMs: 16.6,
      renderCpuMs: 2.1,
      drawCalls: 120,
      activeMeshes: 40,
      totalMeshes: 100,
      activeIndices: 1000,
      materials: 20,
      textures: 10,
      lights: 4,
      shadowMaps: 1,
      renderWidth: 1280,
      renderHeight: 720,
      hardwareScale: 1,
    }));
    const diag = createDiagnosticsUI(ui, sample);
    ui.draw = () => {
      all();
      ui.ctx.fillRect(0, 0, 40, 20);
      diag.draw();
    };
    diag.toggle();
    frame(0);
    // Let the scroll area's initial content-height measurement settle.
    frame(50);
    expect(sample).toHaveBeenCalledTimes(1);
    // Unrelated full repaints within 480 ms reuse the cached sample.
    ui.invalidate();
    frame(50);
    ui.invalidate();
    frame(50);
    expect(sample).toHaveBeenCalledTimes(1);
    all.mockClear();
    // The 500 ms timer repaints only the diagnostics piece, not the whole HUD.
    now += 500;
    vi.advanceTimersByTime(500);
    const sent = frame(0);
    expect(sample).toHaveBeenCalledTimes(2);
    expect(all).not.toHaveBeenCalled();
    expect(sent.length).toBeGreaterThan(0);
    for (const { part } of sent) {
      expect(part!.w).toBeLessThan(1280);
      expect(part!.h).toBeLessThan(720);
    }
    expect(ui.paintMetrics().pieces).toBeGreaterThanOrEqual(1);
    diag.dispose();
  } finally {
    vi.useRealTimers();
  }
});

test("F3 diagnostics draws on phones in portrait and landscape with FPS at top, touch scroll, >=44 px close, and zero cost closed", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  touchScreen();
  try {
    for (const [w, h] of [
      [390, 844],
      [844, 390],
    ] as const) {
      const { ui, frame } = kit(w, h);
      ui.phone = phone;
      ui.pointerType = "touch";
      const sample = vi.fn(() => ({
        fps: 60,
        frameMs: 16.6,
        renderCpuMs: 2.1,
        drawCalls: 120,
        activeMeshes: 40,
        totalMeshes: 100,
        activeIndices: 1000,
        materials: 20,
        textures: 10,
        lights: 4,
        shadowMaps: 1,
        renderWidth: w,
        renderHeight: h,
        hardwareScale: 1,
      }));
      const fpsYs: number[] = [];
      const origFillText = ui.ctx.fillText.bind(ui.ctx);
      ui.ctx.fillText = ((text: string, x: number, y: number, max?: number) => {
        if (text === "60 fps") fpsYs.push(y);
        origFillText(text, x, y, max);
      }) as CanvasRenderingContext2D["fillText"];
      const diag = createDiagnosticsUI(ui, sample);
      ui.draw = () => {
        diag.draw();
      };
      // Closed: zero samples, zero hits.
      frame(0);
      expect(sample).not.toHaveBeenCalled();
      expect(ui.hits).toHaveLength(0);

      // Open on phone.
      diag.toggle();
      frame(0);
      frame(50);
      expect(sample).toHaveBeenCalledTimes(1);
      const surface = ui.hits.find((hit) => hit.id === "diagnostics-surface");
      const closeBtn = ui.hits.find((hit) => hit.id === "diagnostics-close");
      const scroller = ui.hits.find(
        (hit) => hit.id === "diagnostics-page-scroll",
      );
      expect(surface, `surface at ${w}x${h}`).toBeDefined();
      expect(closeBtn, `close at ${w}x${h}`).toBeDefined();
      expect(scroller, `scroller at ${w}x${h}`).toBeDefined();
      expect(surface!.rect.w).toBeLessThanOrEqual(356);
      expect(surface!.rect.x).toBeGreaterThanOrEqual(0);
      expect(surface!.rect.x + surface!.rect.w).toBeLessThanOrEqual(w);
      expect(surface!.rect.y + surface!.rect.h).toBeLessThanOrEqual(h);
      expect(closeBtn!.rect.w).toBeGreaterThanOrEqual(44);
      expect(closeBtn!.rect.h).toBeGreaterThanOrEqual(44);
      const fpsTopBefore = fpsYs.at(-1)!;
      expect(fpsTopBefore).toBeLessThan(scroller!.rect.y);

      // Touch pan / scroll keeps FPS line pinned at the top.
      expect(
        diag.scroll(120, scroller!.rect.x + 10, scroller!.rect.y + 10),
      ).toBe(true);
      fpsYs.length = 0;
      frame(50);
      expect(fpsYs.at(-1)).toBe(fpsTopBefore);

      // Close button closes and notifies renderer.
      closeBtn!.action?.();
      expect(diag.isOpen()).toBe(false);
      expect(sample).toHaveBeenLastCalledWith(false);
      diag.dispose();
    }
  } finally {
    vi.useRealTimers();
  }
});

test("placeActionTip snaps arrow coordinates to whole pixels so sub-pixel anchor jitter produces identical geometry", () => {
  const bounds = { x: 0, y: 0, w: 1280, h: 720 };
  const size = { w: 140, h: 48 };
  const a = placeActionTip(
    { x: 400.12, y: 300.21, w: 60, h: 40 },
    size,
    bounds,
  );
  const b = placeActionTip(
    { x: 400.44, y: 300.48, w: 60, h: 40 },
    size,
    bounds,
  );
  expect(a).toEqual(b);
  expect(Number.isInteger(a!.arrow.x)).toBe(true);
  expect(Number.isInteger(a!.arrow.y)).toBe(true);
});

test("world-following anchor and point holds suppress 1-2 px settle repaints and follow slow 0.5 px/frame drift smoothly without stepping", () => {
  // 1. Settling by 1-2 px while at rest produces zero repaints on CanvasUI.
  const { ui, frame } = kit(1280, 720);
  const anchorHold = createAnchorHold();
  let rawAnchor: Rect = { x: 500, y: 300, w: 80, h: 60 };
  let heldAnchor = anchorHold.hold("helm", rawAnchor, 240, 180);
  const pieceDraw = vi.fn();
  ui.followByPiece = () => {
    heldAnchor = anchorHold.hold("helm", rawAnchor, 240, 180);
    return {
      beside: `${heldAnchor.x},${heldAnchor.y},${heldAnchor.w},${heldAnchor.h}`,
    };
  };
  ui.draw = () => {
    ui.piece("beside", () => {
      pieceDraw();
      ui.ctx.fillRect(heldAnchor.x, heldAnchor.y, 40, 20);
    });
  };
  frame(0);
  pieceDraw.mockClear();
  for (const [dx, dy] of [
    [0.8, 0.5],
    [1.6, 1.1],
    [2.2, 1.8],
    [2.0, 1.9],
  ]) {
    rawAnchor = { x: 500 + dx, y: 300 + dy, w: 80, h: 60 };
    expect(frame(16)).toEqual([]);
  }
  expect(pieceDraw).not.toHaveBeenCalled();

  // 2. Slow drift of 0.5 px per picture: once released past 3 px, moves steadily
  //    with no step larger than 1 px per picture (no 3 px staircase jumps).
  let prevX = heldAnchor.x;
  let released = false;
  let maxStepAfterRelease = 0;
  let movedStepsAfterRelease = 0;
  for (let i = 1; i <= 30; i++) {
    rawAnchor = { x: 500 + i * 0.5, y: 300, w: 80, h: 60 };
    frame(16);
    const step = Math.abs(heldAnchor.x - prevX);
    if (!released && step > 0) {
      released = true;
    } else if (released) {
      maxStepAfterRelease = Math.max(maxStepAfterRelease, step);
      if (step > 0) movedStepsAfterRelease++;
    }
    prevX = heldAnchor.x;
  }
  expect(released).toBe(true);
  expect(maxStepAfterRelease).toBeLessThanOrEqual(1);
  expect(movedStepsAfterRelease).toBeGreaterThanOrEqual(10);
  expect(heldAnchor.x).toBe(515);

  // 3. After ~200 ms of stillness, the hold re-engages and suppresses 1-2 px drift again.
  for (let i = 0; i < 14; i++) frame(16); // 224 ms still
  pieceDraw.mockClear();
  rawAnchor = { x: 516.5, y: 301.2, w: 80, h: 60 };
  expect(frame(16)).toEqual([]);
  expect(pieceDraw).not.toHaveBeenCalled();

  // 4. Same rest-only hold + smooth 0.5 px/frame drift for point labels.
  const pointHold = createPointHold();
  let pPrev = pointHold.hold("npc-1", 200, 150);
  expect(pointHold.hold("npc-1", 201.9, 151.8)).toEqual(pPrev);
  let pReleased = false;
  let pMaxStep = 0;
  let pMoved = 0;
  for (let i = 1; i <= 24; i++) {
    now += 16;
    const p = pointHold.hold("npc-1", 200 + i * 0.5, 150);
    const step = Math.abs(p.x - pPrev.x);
    if (!pReleased && step > 0) pReleased = true;
    else if (pReleased) {
      pMaxStep = Math.max(pMaxStep, step);
      if (step > 0) pMoved++;
    }
    pPrev = p;
  }
  expect(pReleased).toBe(true);
  expect(pMaxStep).toBeLessThanOrEqual(1);
  expect(pMoved).toBeGreaterThanOrEqual(8);
  // Rest >= 200 ms re-engages hold.
  now += 220;
  const settled = pointHold.hold("npc-1", 212, 150);
  now += 16;
  expect(pointHold.hold("npc-1", 213.5, 151.4)).toEqual(settled);
  pointHold.prune(new Set());
  expect(pointHold.hold("npc-1", 214, 151)).toEqual({ x: 214, y: 151 });
});

test("an opaque live inset repaints over its panel inside a scroll clip, but never over another window", () => {
  const { ui, frame } = kit();
  const panel = vi.fn(),
    inset = { x: 24, y: 46, w: 104, h: 50 };
  let covered = false;
  ui.draw = () => {
    panel();
    ui.ctx.fillRect(10, 10, 200, 200);
    ui.ctx.save();
    ui.ctx.beginPath();
    ui.ctx.rect(18, 46, 150, 100);
    ui.ctx.clip();
    ui.piece("camera", () => ui.ctx.fillRect(22, 32, 108, 68), inset);
    ui.ctx.restore();
    if (covered) ui.ctx.fillRect(60, 60, 100, 100);
  };
  frame();
  ui.repaint("camera", 0);
  expect(frame()).toEqual([
    { on: "panels", part: { x: 48, y: 92, w: 208, h: 100 } },
  ]);
  expect(panel).toHaveBeenCalledTimes(1);
  covered = true;
  ui.invalidate();
  frame();
  ui.repaint("camera", 0);
  frame();
  expect(panel).toHaveBeenCalledTimes(3);
});

test("work marks follow high-refresh camera motion smoothly on the marks layer without full HUD repaints", () => {
  let cameraMoved = false;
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
    cameraMoved: () => cameraMoved,
    stop() {},
  })) as unknown as CanvasSurface;
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: 1280,
      clientHeight: 720,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    surface,
  );
  const hold = createPointHold();
  const panelDraw = vi.fn();
  let raw = { x: 400, y: 260 };
  let held = raw;
  const drawn: { x: number; y: number }[] = [];

  ui.frameRevision = () => {
    held = hold.hold("npc-a", raw.x, raw.y, {
      moving: ui.cameraMoved,
      step: 0,
      restStep: ui.devicePixel,
    });
    return "";
  };
  ui.draw = () => {
    panelDraw();
    ui.ctx.fillRect(0, 0, 1280, 40);
    ui.ctx.fillRect(980, 80, 260, 220);
  };
  ui.marks = {
    revision: () =>
      workMarkRevision(
        [{ id: "npc-a", ready: false, x: held.x, y: held.y }],
        ui.devicePixel,
      ),
    draw: () => {
      drawn.push({ x: held.x, y: held.y });
      drawWorkMark(
        ui,
        { id: "npc-a", ready: false, x: held.x, y: held.y },
        { bounds: { x: 0, y: 40, w: 1280, h: 680 } },
      );
    },
  };

  const step = (ms = 1000 / 175) => {
    now += ms;
    sent.length = 0;
    ui.paint();
    return [...sent];
  };

  // Initial settle at rest.
  step(16);
  panelDraw.mockClear();
  drawn.length = 0;

  // 1. Static idle breathing (< 3 px) while camera is still produces zero repaints or uploads.
  cameraMoved = false;
  for (let i = 0; i < 40; i++) {
    raw = {
      x: 400 + Math.sin(i * 0.2) * 0.8,
      y: 260 + Math.cos(i * 0.2) * 1.1,
    };
    expect(step()).toEqual([]);
  }
  expect(panelDraw).not.toHaveBeenCalled();
  expect(drawn).toHaveLength(0);

  // 2. Slow 175 Hz camera motion (0.25 px/frame from rest): releases on frame 1 with zero
  //    stick-then-snap and zero panel repaints, even when crossing over a panel area.
  cameraMoved = true;
  raw = { x: 400, y: 260 };
  for (let i = 1; i <= 20; i++) {
    raw = { x: 400 + i * 0.25, y: 260 + i * 0.15 };
    const uploads = step();
    expect(uploads.length).toBeGreaterThan(0);
    expect(uploads.every((u) => u.on === "marks")).toBe(true);
    expect(drawn.at(-1)).toEqual(raw);
  }
  expect(panelDraw).not.toHaveBeenCalled();

  // 3. Camera stops while NPC continues idle breathing: re-locks cleanly after restMs to
  //    crisp device-pixel alignment and stops uploading.
  cameraMoved = false;
  const stoppedAt = { ...raw };
  for (let i = 0; i < 45; i++) {
    raw = {
      x: stoppedAt.x + Math.sin(i * 0.25) * 0.7,
      y: stoppedAt.y + Math.cos(i * 0.25) * 0.9,
    };
    step();
  }
  drawn.length = 0;
  for (let i = 0; i < 40; i++) {
    raw = {
      x: stoppedAt.x + Math.sin(i * 0.25) * 0.7,
      y: stoppedAt.y + Math.cos(i * 0.25) * 0.9,
    };
    expect(step()).toEqual([]);
  }
  expect(drawn).toHaveLength(0);
  expect(panelDraw).not.toHaveBeenCalled();
  // Locked coordinate sits cleanly on a device pixel boundary (dpr=2 -> 0.5 UI px grid).
  expect(
    Math.abs(held.x / ui.devicePixel - Math.round(held.x / ui.devicePixel)),
  ).toBeLessThan(1e-9);
  expect(
    Math.abs(held.y / ui.devicePixel - Math.round(held.y / ui.devicePixel)),
  ).toBeLessThan(1e-9);
});

test("workMarkRevision tracks sub-pixel motion without 2px stair-stepping and drawWorkMark translates rigidly", () => {
  const { ui } = kit(800, 600);
  const a = workMarkRevision(
    [{ id: "n1", ready: false, x: 100.0, y: 200.0 }],
    1,
  );
  const b = workMarkRevision(
    [{ id: "n1", ready: false, x: 100.5, y: 200.0 }],
    1,
  );
  const c = workMarkRevision(
    [{ id: "n1", ready: false, x: 101.0, y: 200.0 }],
    1,
  );
  expect(a).not.toBe(b);
  expect(b).not.toBe(c);

  const translated: [number, number][] = [];
  const origTranslate = ui.ctx.translate.bind(ui.ctx);
  vi.spyOn(ui.ctx, "translate").mockImplementation((x, y) => {
    translated.push([x, y]);
    return origTranslate(x, y);
  });
  const rect = drawWorkMark(
    ui,
    { id: "n1", ready: true, x: 123.35, y: 245.65 },
    { bounds: { x: 0, y: 0, w: 800, h: 600 } },
  );
  expect(rect).toEqual({
    x: 123.35 - 13,
    y: 245.65 - 32,
    w: 26,
    h: 26,
  });
  expect(translated[0]).toEqual([123.35, 245.65]);
  // Avoid rects still hide overlapping marks.
  expect(
    drawWorkMark(
      ui,
      { id: "n1", ready: true, x: 123.35, y: 245.65 },
      {
        bounds: { x: 0, y: 0, w: 800, h: 600 },
        avoid: [{ x: 110, y: 210, w: 40, h: 40 }],
      },
    ),
  ).toBeUndefined();
});
