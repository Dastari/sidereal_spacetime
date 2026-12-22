import { afterEach, expect, test, vi } from "vitest";
import {
  applyPaint,
  paintChannels,
  paintKey,
  paintedIcon,
  paintedCellLimit,
  type GearPaint,
} from "./gear-paint";
import { createGearPaintControls } from "./gear-paint-controls";
import type { CanvasUI } from "./toolkit";

afterEach(() => vi.unstubAllGlobals());

test("only chosen material responses affect the original icon, preserving coverage and highlights", () => {
  expect(paintKey({})).toBe("");
  for (const [index, k] of paintChannels.entries()) {
    const key = paintKey({ [k]: "#F03060" });
    const pixels = new Uint8ClampedArray([
      8, 9, 10, 124, 2, 3, 4, 255, 22, 33, 44, 0, 55, 66, 77, 255,
    ]);
    const mask = new Uint8ClampedArray([
      index + 1,
      0,
      255,
      255,
      ((index + 1) % 6) + 1,
      0,
      255,
      255,
      index + 1,
      0,
      255,
      255,
      index + 1,
      0,
      255,
      0,
    ]);
    applyPaint(pixels, mask, key);
    expect([...pixels]).toEqual([
      240, 48, 96, 124, 2, 3, 4, 255, 22, 33, 44, 0, 55, 66, 77, 255,
    ]);
    mask.set([index + 1, 48, 136, 255]);
    applyPaint(pixels, mask, paintKey({ [k]: "#0000ff" }));
    expect([...pixels.slice(0, 4)]).toEqual([48, 48, 184, 124]);
  }
});

test("optional channel weights blend painted sRGB bytes without changing other channels or alpha", () => {
  const factory = new Uint8ClampedArray([100, 50, 10, 178, 100, 50, 10, 72]);
  const mask = new Uint8ClampedArray([3, 0, 255, 255, 1, 0, 255, 255]);
  const key = "#c8966e//#c8966e///";
  const freight = factory.slice();
  applyPaint(freight, mask, key, [1, 1, 0.32, 1, 1, 1]);
  expect([...freight]).toEqual([132, 82, 42, 178, 200, 150, 110, 72]);
  applyPaint(factory, mask, key);
  expect([...factory]).toEqual([200, 150, 110, 178, 200, 150, 110, 72]);
});

test("cache reuses a tile between edits, bounds the working set and tolerates failed reads", () => {
  const ui = {} as CanvasUI;
  const bitmap = {
    naturalWidth: 100,
    naturalHeight: 100,
    complete: true,
  } as HTMLImageElement;
  const ctx = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4) })),
    putImageData: vi.fn(),
  };
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ctx }),
  });
  const draw = (x: number, color = "#123456") =>
    paintedIcon(ui, bitmap, bitmap, x, 0, 1, paintKey({ suit: color }));
  const first = draw(0);
  expect(first).toBeDefined();
  expect(draw(0)).toBe(first);
  expect(ctx.putImageData).toHaveBeenCalledTimes(1);
  expect(draw(0, "#654321")).toBe(first);
  expect(ctx.putImageData).toHaveBeenCalledTimes(2);
  const base = { ...bitmap },
    mask = { ...bitmap };
  const key = paintKey({ suit: "#654321" });
  const standalone = paintedIcon(ui, base, mask, 0, 0, 1, key);
  expect(standalone).toBeDefined();
  expect(standalone).not.toBe(first);
  expect(paintedIcon(ui, bitmap, mask, 0, 0, 1, key)).not.toBe(standalone);
  expect(paintedIcon(ui, base, bitmap, 0, 0, 1, key)).not.toBe(standalone);
  expect(paintedIcon(ui, base, mask, 0, 0, 2, key)).not.toBe(standalone);
  expect(paintedIcon(ui, base, mask, 0, 0, 1, key)).toBe(standalone);
  expect(ctx.putImageData).toHaveBeenCalledTimes(6);
  for (let i = 1; i <= paintedCellLimit; i++) draw(i);
  expect(draw(0)).not.toBe(first);
  ctx.getImageData.mockImplementationOnce(() => {
    throw Error("blocked");
  });
  expect(draw(0, "#ffccee")).toBeUndefined();
  expect(draw(0)).toBeDefined();
});

test("palette browsing, edits and resets never modify the character's other fields", () => {
  let look: GearPaint & { hair: string } = { hair: "#123456" };
  const change = vi.fn((p: GearPaint) => {
    look = { ...look, ...p };
  });
  const draw = createGearPaintControls("p");
  const inputs = new Map<string, { act: () => void; disabled?: boolean }>();
  let edit: (v: string) => void;
  const ui = {
    invalidate: vi.fn(),
    ctx: new Proxy(
      { createLinearGradient: () => ({ addColorStop: () => {} }) },
      { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => {}) },
    ),
    hits: [{ label: "" }],
    text: vi.fn(),
    measureWidth: (_font: string, text: string) => text.length * 7,
    input: vi.fn((_id, _label, _value, _r, fn) => {
      edit = fn;
    }),
    button: (
      id: string,
      _label: string,
      _r: unknown,
      act: () => void,
      opts: { disabled?: boolean },
    ) => inputs.set(id, { act, disabled: opts.disabled }),
  } as unknown as CanvasUI;
  const frame = (disabled = false) =>
    draw(ui, { x: 0, y: 0, w: 340, h: 440 }, look, change, disabled);
  const click = (id: string) => {
    const b = inputs.get("p-" + id)!;
    if (!b.disabled) b.act();
    frame();
  };
  frame(true);
  click("scheme");
  click("next");
  expect(change).not.toHaveBeenCalled();
  const palettes = new Set<string>();
  for (let i = 0; i < 5; i++) {
    click("scheme");
    palettes.add(paintKey(look));
    click("next");
    for (const k of paintChannels) expect(look[k]).toMatch(/^#[0-9a-f]{6}$/);
  }
  expect(palettes.size).toBe(5);
  click("light");
  edit!("invalid");
  frame();
  click("apply");
  expect(change).toHaveBeenCalledTimes(5);
  edit!("#FFC338");
  frame();
  click("apply");
  expect(look.light).toBe("#ffc338");
  click("clear");
  expect(look.light).toBeUndefined();
  expect(look.suit).toBeDefined();
  click("factory");
  expect(JSON.parse(JSON.stringify(look))).toEqual({ hair: "#123456" });
});
