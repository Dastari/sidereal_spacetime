import { kitFixture } from "./kit/test-fixture";
import { drawStateRow } from "./service-rows";
import { afterEach, expect, it, vi } from "vitest";
import { createServiceWindow, drawServiceChoice } from "./service-window";
import type { CanvasUI } from "./toolkit";
it.each([188, 276, 386])(
  "keeps the labelled choice and action together at %i px",
  (w) => {
    const button = vi.fn(),
      text = vi.fn();
    const r = { x: 22, y: 10, w, h: 64 };
    const aligned: boolean[] = [];
    const choice = {
      id: "locker",
      text: "Storage",
      badge: "Wall",
      detail: "12 slots",
      run: vi.fn(),
    };
    const ctx = { save() {}, restore() {}, textAlign: "left" },
      onButton = (paint: () => void) => paint();
    const measureWidth = (_: string, value: string) => value.length * 7;
    text.mockImplementation(() => aligned.push(ctx.textAlign === "right"));
    drawServiceChoice(
      { ctx, button, onButton, text, measureWidth } as unknown as CanvasUI,
      r,
      choice,
    );
    expect(button).toHaveBeenCalledExactlyOnceWith(
      "locker",
      "",
      r,
      choice.run,
      expect.objectContaining({ description: "Storage. Wall. 12 slots" }),
    );
    for (const [i, [, x, y, size, , width]] of text.mock.calls.entries()) {
      expect(x + (aligned[i] ? 0 : width)).toBeLessThanOrEqual(r.x + w);
      expect(y + size).toBeLessThanOrEqual(r.y + r.h);
    }
    button.mock.calls[0][3]();
    expect(choice.run).toHaveBeenCalledOnce();
  },
);

afterEach(() => vi.unstubAllGlobals());

function thumbnailFixture() {
  const images: Icon[] = [];
  class Icon {
    src = "";
    complete = false;
    naturalWidth = 128;
    naturalHeight = 128;
    onload?: () => void;
    constructor() {
      images.push(this);
    }
  }
  vi.stubGlobal("Image", Icon);
  const drawImage = vi.fn();
  const ui = {
    button: vi.fn(),
    onButton: (paint: () => void) => paint(),
    text: vi.fn(),
    measureWidth: (_: string, value: string) => value.length * 7,
    invalidate: vi.fn(),
    ctx: new Proxy(
      { drawImage },
      { get: (o, k) => Reflect.get(o, k) ?? (() => {}) },
    ),
  };
  const paint = (key = "#ffffff/////", width = 360, url = "base.png") =>
    drawServiceChoice(
      ui as unknown as CanvasUI,
      { x: 0, y: 0, w: width, h: 64 },
      {
        id: "case",
        text: "Case",
        badge: "Small",
        detail: "Detail",
        thumbnail: url,
        thumbnailPaint: { key, mask: "mask.png" },
        run: vi.fn(),
      },
    );
  return { images, drawImage, ui, paint };
}

it("shows the base while the mask loads, then reuses the tile until its colours change", () => {
  const { images, drawImage, ui, paint } = thumbnailFixture();
  const ctx = {
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    putImageData: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([1, 0, 255, 255]) }),
  };
  const tile = { getContext: () => ctx };
  vi.stubGlobal("document", { createElement: () => tile });
  paint(undefined, 180);
  expect(images).toHaveLength(0);
  paint();
  expect(images.map((i) => i.src)).toEqual(["base.png"]);
  expect(drawImage).not.toHaveBeenCalled();
  images[0].complete = true;
  images[0].onload!();
  expect(ui.invalidate).toHaveBeenCalledOnce();
  paint();
  expect(images[1].src).toBe("mask.png");
  expect(drawImage.mock.lastCall![0]).toBe(images[0]);
  images[1].complete = true;
  images[1].onload!();
  paint();
  expect(drawImage.mock.lastCall![0]).toBe(tile);
  expect(ctx.putImageData).toHaveBeenCalledOnce();
  paint();
  expect(ctx.putImageData).toHaveBeenCalledOnce();
  paint("#ff0000/////");
  expect(ctx.putImageData).toHaveBeenCalledTimes(2);
  paint("");
  expect(drawImage.mock.lastCall![0]).toBe(images[0]);
  expect(images).toHaveLength(2);
});

it("falls back to the factory image for broken and mismatched masks and bounds image retention", () => {
  const { images, drawImage, paint } = thumbnailFixture();
  paint();
  images[0].complete = true;
  paint();
  images[1].complete = true;
  for (const width of [0, 64]) {
    images[1].naturalWidth = width;
    paint();
    expect(drawImage.mock.lastCall![0]).toBe(images[0]);
  }
  expect(images).toHaveLength(2);
  for (let i = 0; i < 50; i++) paint("", 360, i + ".png");
  expect(images[0].onload).toBeNull();
  paint("");
  expect(images.at(-1)!.src).toBe("base.png");
});

it("gives a choice's own drawing the picture's place, and leaves it out when narrow", () => {
  const { ui } = thumbnailFixture(),
    icon = vi.fn(),
    paint = (w: number) =>
      drawServiceChoice(
        ui as unknown as CanvasUI,
        { x: 0, y: 0, w, h: 64 },
        {
          id: "a",
          text: "Rifle",
          badge: "Take",
          detail: "",
          icon,
          run: vi.fn(),
        },
      );
  paint(360);
  expect(icon).toHaveBeenCalledExactlyOnceWith(ui, {
    x: 8,
    y: 4,
    w: 56,
    h: 56,
  });
  // The words start to the right of it.
  expect(ui.text.mock.calls[0]![1]).toBeGreaterThanOrEqual(64);
  paint(180);
  expect(icon).toHaveBeenCalledOnce();
});

it("shows where a taken item is in full, and shortens the name before it", () => {
  const { ui } = thumbnailFixture();
  drawServiceChoice(
    ui as unknown as CanvasUI,
    { x: 0, y: 0, w: 432, h: 64 },
    {
      id: "a",
      text: "PS-16 Scour",
      badge: "In your backpack",
      detail: "Close range",
      icon: vi.fn(),
      run: vi.fn(),
    },
  );
  const [name, badge] = ui.text.mock.calls;
  expect(badge![5]).toBeGreaterThanOrEqual(16 * 7);
  expect(name![1] + name![5]).toBeLessThan(badge![1] - badge![5]);
});

it("draws a service entry picture without giving a read-only row a control", () => {
  const f = kitFixture(400, 140),
    icon = vi.fn();
  f.ui.draw = () =>
    drawStateRow(
      f.ui,
      { kind: "entry", id: "part", title: "Frame", meta: "3 / 5", icon },
      { x: 5, y: 5, w: 360, h: 60 },
    );
  f.paint();
  expect(icon).toHaveBeenCalled();
  expect(f.has("part")).toBe(false);
});

it("wraps a service warning beside its icon before the next action", () => {
  const f = kitFixture(390, 640);
  const warning =
    "Leave room in the hold for a return shipment. The loose cargo on deck cannot travel safely.";
  const run = vi.fn();
  const service = createServiceWindow(
    () => ({
      title: "Load cargo",
      rows: [
        { kind: "text", text: warning, tone: "warning" },
        { kind: "button", id: "load", text: "Load cargo", primary: true, run },
      ],
    }),
    vi.fn(),
  );
  const lines: { text: string; x: number; y: number }[] = [];
  f.ui.ctx.fillText = (text, x, y) => {
    const line = text.trim();
    if (line && warning.includes(line)) lines.push({ text: line, x, y });
  };
  f.ui.draw = () => {
    lines.length = 0;
    service.draw(f.ui);
  };
  f.paint();
  const button = f.find("load").rect;
  expect(lines.length).toBeGreaterThan(1);
  expect(lines.map((l) => l.text).join(" ")).toBe(warning);
  for (const line of lines) {
    expect(line.x).toBeGreaterThan(button.x + 18);
    expect(line.y + 14).toBeLessThan(button.y);
  }
  f.click("load");
  expect(run).toHaveBeenCalledOnce();
});
