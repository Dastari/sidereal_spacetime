import { afterEach, describe, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { sceneSurface } from "./scene-surface";
import { CanvasUI, visualStateEqual } from "./toolkit";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("visualStateEqual", () => {
  test("compares primitives, NaN, signed zero, and bigint deterministically", () => {
    expect(visualStateEqual(1, 1)).toBe(true);
    expect(visualStateEqual(1, 2)).toBe(false);
    expect(visualStateEqual("ready", "ready")).toBe(true);
    expect(visualStateEqual("ready", "offline")).toBe(false);
    expect(visualStateEqual(true, true)).toBe(true);
    expect(visualStateEqual(true, false)).toBe(false);
    expect(visualStateEqual(null, null)).toBe(true);
    expect(visualStateEqual(null, undefined)).toBe(false);
    expect(visualStateEqual(undefined, undefined)).toBe(true);
    expect(visualStateEqual(Number.NaN, Number.NaN)).toBe(true);
    expect(visualStateEqual(0, -0)).toBe(false);
    expect(visualStateEqual(42n, 42n)).toBe(true);
    expect(visualStateEqual(42n, 43n)).toBe(false);
    expect(visualStateEqual(42n, 42)).toBe(false);
  });

  test("ignores function reference identity while preserving presence vs absence", () => {
    const fnA = () => "a";
    const fnB = () => "b";
    expect(visualStateEqual(fnA, fnB)).toBe(true);
    expect(visualStateEqual(fnA, undefined)).toBe(false);
    expect(visualStateEqual(undefined, fnB)).toBe(false);
    expect(
      visualStateEqual(
        { label: "Engage", onClick: fnA, nested: { onMove: fnA } },
        { label: "Engage", onClick: fnB, nested: { onMove: fnB } },
      ),
    ).toBe(true);
    expect(
      visualStateEqual(
        { label: "Engage", onClick: fnA },
        { label: "Engage", onClick: undefined },
      ),
    ).toBe(false);
    expect(
      visualStateEqual({ label: "Engage", onClick: fnA }, { label: "Engage" }),
    ).toBe(false);
  });

  test("deeply compares arrays, nested plain objects, Dates, RegExps, typed arrays, Maps, and Sets", () => {
    expect(
      visualStateEqual(
        {
          items: [{ id: "1", qty: 3, seq: 9n }],
          meta: { when: new Date(1000), re: /abc/i },
          bytes: new Uint8Array([1, 2, 3]),
          tags: new Set(["eva", "helm"]),
          map: new Map([["a", { x: 1 }]]),
        },
        {
          items: [{ id: "1", qty: 3, seq: 9n }],
          meta: { when: new Date(1000), re: /abc/i },
          bytes: new Uint8Array([1, 2, 3]),
          tags: new Set(["eva", "helm"]),
          map: new Map([["a", { x: 1 }]]),
        },
      ),
    ).toBe(true);

    expect(
      visualStateEqual(
        { items: [{ id: "1", qty: 3 }] },
        { items: [{ id: "1", qty: 4 }] },
      ),
    ).toBe(false);
    expect(visualStateEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(visualStateEqual([1], { 0: 1 })).toBe(false);
    expect(
      visualStateEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3])),
    ).toBe(false);
    expect(visualStateEqual(new Date(1000), new Date(2000))).toBe(false);
  });

  test("handles cyclic graphs, shared DAG references, deep nesting guard, and class instances safely", () => {
    const cycleA: Record<string, unknown> = { name: "loop" };
    cycleA.self = cycleA;
    const cycleB: Record<string, unknown> = { name: "loop" };
    cycleB.self = cycleB;
    expect(visualStateEqual(cycleA, cycleB)).toBe(true);

    const cycleC: Record<string, unknown> = { name: "loop" };
    cycleC.self = { name: "loop", self: null };
    expect(visualStateEqual(cycleA, cycleC)).toBe(false);

    const shared = { x: 10, y: 20 };
    expect(
      visualStateEqual(
        { first: shared, second: shared },
        { first: { x: 10, y: 20 }, second: { x: 10, y: 20 } },
      ),
    ).toBe(true);

    // Exceeding max traversal depth fails safe (returns false to avoid missed repaints).
    let deepA: Record<string, unknown> = { leaf: 1 };
    let deepB: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 40; i++) {
      deepA = { child: deepA };
      deepB = { child: deepB };
    }
    expect(visualStateEqual(deepA, deepB)).toBe(false);

    class Box {
      constructor(readonly value: number) {}
    }
    const box = new Box(1);
    expect(visualStateEqual(box, box)).toBe(true);
    expect(visualStateEqual(new Box(1), new Box(1))).toBe(false);
  });
});

function createToolkitFixture() {
  const canvasHandlers = new Map<string, Function>();
  const windowHandlers = new Map<string, Function>();
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: (name: string, fn: Function) =>
      windowHandlers.set(name, fn),
    removeEventListener() {},
  });
  vi.stubGlobal("document", {
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (target, key) => Reflect.get(target, key) ?? noop,
      set: (target, key, value) => Reflect.set(target, key, value),
    },
  );
  const engine = new NullEngine();
  vi.spyOn(engine, "createCanvas").mockReturnValue({
    width: 800,
    height: 600,
    getContext: () => ctx,
    remove() {},
  } as never);
  const scene = new Scene(engine);
  const camera = new FreeCamera("cam", new Vector3(0, 2, -8), scene);
  camera.setTarget(Vector3.Zero());
  const canvas = {
    clientWidth: 800,
    clientHeight: 600,
    style: {} as Record<string, string>,
    dataset: {} as Record<string, string>,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => true,
    releasePointerCapture() {},
    setAttribute() {},
    addEventListener: (name: string, fn: Function) =>
      canvasHandlers.set(name, fn),
    removeEventListener() {},
  } as unknown as HTMLCanvasElement;

  const ui = new CanvasUI(canvas, sceneSurface(scene));
  const updateSpy = vi.spyOn(ui.texture, "update");
  let now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);

  const emitPointer = (name: string, x: number, y: number, button = 0) =>
    canvasHandlers.get(name)?.({
      clientX: x,
      clientY: y,
      button,
      shiftKey: false,
      pointerId: 1,
      pointerType: "mouse",
      preventDefault() {},
      stopImmediatePropagation() {},
    });

  return {
    ui,
    canvas,
    updateSpy,
    emitPointer,
    emitBlur: () => windowHandlers.get("blur")?.(),
    step(ms = 40) {
      now += ms;
      ui.paint();
    },
    dispose() {
      ui.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}

describe("CanvasUI paintMetrics and idle invalidation avoidance", () => {
  test("passive HUD regions repaint on entry and exit without taking input", () => {
    const f = createToolkitFixture();
    const seen: boolean[] = [];
    f.ui.draw = () => {
      seen.push(f.ui.passiveHover({ x: 20, y: 20, w: 180, h: 50 }));
    };
    f.ui.paint();
    for (const x of [50, 60, 80, 320]) {
      f.emitPointer("pointermove", x, 30);
      f.step();
    }
    expect(seen).toEqual([false, true, false]);
    expect(f.ui.hits).toHaveLength(0);
    expect(f.ui.panels).toHaveLength(0);
    f.dispose();
  });
  test("reports exact repaint, texture upload, and skipped-unchanged counts", () => {
    const f = createToolkitFixture();
    const onClick = vi.fn();
    f.ui.draw = () => {
      f.ui.button("act", "Act", { x: 20, y: 20, w: 100, h: 36 }, onClick);
    };
    expect(f.ui.paintMetrics()).toEqual({
      repaints: 0,
      skippedUnchanged: 0,
      textureUploads: 0,
    });

    // Initial paint executes once.
    f.ui.paint();
    expect(f.ui.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 0,
      textureUploads: 1,
    });
    expect(f.updateSpy).toHaveBeenCalledTimes(1);

    // Idle frames do not repaint or upload textures.
    f.step();
    f.step();
    f.step();
    expect(f.ui.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 0,
      textureUploads: 1,
    });
    expect(f.updateSpy).toHaveBeenCalledTimes(1);

    f.ui.recordSkippedUnchanged();
    f.ui.recordSkippedUnchanged();
    expect(f.ui.paintMetrics()).toEqual({
      repaints: 1,
      skippedUnchanged: 2,
      textureUploads: 1,
    });

    f.dispose();
  });

  test("skips repaints for empty-space pointer motion and clicks, but repaints immediately on hover, press, drag, holding, and resize", () => {
    const f = createToolkitFixture();
    const onClick = vi.fn();
    const onDrag = vi.fn();
    f.ui.draw = () => {
      f.ui.button("btn", "Press", { x: 20, y: 20, w: 100, h: 36 }, onClick);
      f.ui.drag("handle", "Move", { x: 200, y: 20, w: 80, h: 36 }, onDrag);
    };
    f.ui.paint();
    expect(f.ui.paintMetrics().repaints).toBe(1);
    expect(f.updateSpy).toHaveBeenCalledTimes(1);

    // Moving or clicking over empty 3D scene space while unfocused produces 0 repaints.
    f.emitPointer("pointermove", 500, 300);
    f.emitPointer("pointermove", 540, 320);
    f.emitPointer("pointerdown", 540, 320);
    f.emitBlur();
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(1);
    expect(f.updateSpy).toHaveBeenCalledTimes(1);

    // Hovering onto the button triggers an immediate repaint.
    f.emitPointer("pointermove", 50, 35);
    f.step();
    expect(f.ui.hover).toBe("btn");
    expect(f.ui.paintMetrics().repaints).toBe(2);
    expect(f.updateSpy).toHaveBeenCalledTimes(2);

    // Clicking the button invokes its callback and repaints press/release states.
    f.emitPointer("pointerdown", 50, 35);
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(3);
    f.emitPointer("pointerup", 50, 35);
    expect(onClick).toHaveBeenCalledTimes(1);
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(4);

    // Leaving the button repaints to clear hover highlight.
    f.emitPointer("pointermove", 500, 300);
    f.step();
    expect(f.ui.hover).toBe("");
    expect(f.ui.paintMetrics().repaints).toBe(5);

    // Clicking empty space while focused clears focus and repaints once.
    expect(f.ui.focus).toBe("btn");
    f.emitPointer("pointerdown", 500, 300);
    expect(f.ui.focus).toBe("");
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(6);

    // Dragging stays fluid and repaints immediately (even < 33 ms).
    f.emitPointer("pointerdown", 220, 35);
    f.emitPointer("pointermove", 250, 35);
    expect(onDrag).toHaveBeenCalled();
    f.step(8);
    expect(f.ui.paintMetrics().repaints).toBe(7);
    f.emitPointer("pointerup", 250, 35);
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(8);

    // Holding an item tracks empty-space pointer motion immediately.
    f.ui.holding = true;
    f.emitPointer("pointermove", 600, 400);
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(9);
    f.ui.holding = false;

    // Resizing immediately repaints and uploads even within throttle window.
    (f.canvas as { clientWidth: number }).clientWidth = 1024;
    f.step(4);
    expect(f.ui.paintMetrics().repaints).toBe(10);
    expect(f.ui.paintMetrics().textureUploads).toBe(10);

    f.dispose();
  });

  test("guards DOM aria-label writes so unchanged focus does not call setAttribute on every repaint", () => {
    const f = createToolkitFixture();
    const setAttr = vi.spyOn(f.canvas, "setAttribute");
    f.ui.draw = () => {
      f.ui.button("btn-a", "Alpha", { x: 20, y: 20, w: 100, h: 36 }, () => {});
      f.ui.button("btn-b", "Beta", { x: 140, y: 20, w: 100, h: 36 }, () => {});
    };

    // First paint writes the initial default aria-label once.
    f.ui.paint();
    expect(setAttr).toHaveBeenCalledTimes(1);
    expect(setAttr).toHaveBeenLastCalledWith(
      "aria-label",
      expect.stringContaining("Sidereal game"),
    );

    // Repeated repaints while focus is unchanged skip setAttribute.
    f.ui.invalidate();
    f.step();
    f.ui.invalidate();
    f.step();
    expect(f.ui.paintMetrics().repaints).toBe(3);
    expect(setAttr).toHaveBeenCalledTimes(1);

    // Moving focus to btn-a writes aria-label once; subsequent repaints skip it.
    f.ui.focus = "btn-a";
    f.ui.invalidate();
    f.step();
    expect(setAttr).toHaveBeenCalledTimes(2);
    expect(setAttr).toHaveBeenLastCalledWith(
      "aria-label",
      expect.stringContaining("Alpha"),
    );

    f.ui.invalidate();
    f.step();
    expect(setAttr).toHaveBeenCalledTimes(2);

    // Switching focus to btn-b updates aria-label once.
    f.ui.focus = "btn-b";
    f.ui.invalidate();
    f.step();
    expect(setAttr).toHaveBeenCalledTimes(3);
    expect(setAttr).toHaveBeenLastCalledWith(
      "aria-label",
      expect.stringContaining("Beta"),
    );

    // Clearing focus restores the default label once.
    f.ui.focus = "";
    f.ui.invalidate();
    f.step();
    expect(setAttr).toHaveBeenCalledTimes(4);
    expect(setAttr).toHaveBeenLastCalledWith(
      "aria-label",
      expect.stringContaining("Sidereal game"),
    );

    f.dispose();
  });

  test("caches text measurements across repeated text() and wrap() calls and invalidates if measureText changes", () => {
    const f = createToolkitFixture();
    const measureSpy = vi.fn((text: string) => ({ width: text.length * 7 }));
    f.ui.ctx.measureText =
      measureSpy as unknown as CanvasRenderingContext2D["measureText"];

    // First truncated text call populates the cache via binary search.
    f.ui.text(
      "Frontier Carbine Mark IV with Extended Barrel",
      10,
      10,
      14,
      "#eff6ff",
      90,
    );
    const firstTextCalls = measureSpy.mock.calls.length;
    expect(firstTextCalls).toBeGreaterThan(0);

    // Repeating the identical text() call performs zero additional measureText calls.
    f.ui.text(
      "Frontier Carbine Mark IV with Extended Barrel",
      10,
      40,
      14,
      "#eff6ff",
      90,
    );
    expect(measureSpy).toHaveBeenCalledTimes(firstTextCalls);

    // First wrap() populates the cache; repeated wrap() and paragraph() hit cache with 0 calls.
    measureSpy.mockClear();
    const copy =
      "A versatile frontier carbine with a stabilized receiver and compact stock.";
    const linesA = f.ui.wrap(copy, 140, 13, "body");
    const firstWrapCalls = measureSpy.mock.calls.length;
    expect(linesA.length).toBeGreaterThan(1);
    expect(firstWrapCalls).toBeGreaterThan(0);

    const linesB = f.ui.wrap(copy, 140, 13, "body");
    expect(linesB).toEqual(linesA);
    f.ui.paragraph(copy, { x: 10, y: 80, w: 140, h: 120 }, 13);
    expect(measureSpy).toHaveBeenCalledTimes(firstWrapCalls);

    // Swapping ctx.measureText dynamically invalidates stale cached widths.
    const wideMeasure = vi.fn((text: string) => ({ width: text.length * 14 }));
    f.ui.ctx.measureText =
      wideMeasure as unknown as CanvasRenderingContext2D["measureText"];
    const widerLines = f.ui.wrap(copy, 140, 13, "body");
    expect(wideMeasure).toHaveBeenCalled();
    expect(widerLines.length).toBeGreaterThan(linesA.length);

    f.dispose();
  });
});
