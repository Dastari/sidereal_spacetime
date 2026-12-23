import { afterEach, describe, expect, test, vi } from "vitest";
import {
  clearItemFrameStampCache,
  drawItemFrame,
  itemRarity,
  type ItemRarity,
} from "./item-frame";

function createRecordingContext(scale = 1) {
  const noop = () => {};
  const gradients = vi.fn(() => ({ addColorStop: noop }));
  const drawImage = vi.fn();
  const setTransform = vi.fn();
  const rect = vi.fn();
  const fillRect = vi.fn();
  const ctx = {
    globalAlpha: 1,
    lineJoin: "miter",
    lineWidth: 1,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    shadowColor: "",
    shadowBlur: 0,
    fillStyle: "" as string | CanvasGradient,
    strokeStyle: "" as string | CanvasGradient,
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect,
    clip: vi.fn(),
    createLinearGradient: gradients,
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect,
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    setLineDash: vi.fn(),
    setTransform,
    scale: vi.fn(),
    drawImage,
    getTransform: () => ({ a: scale, b: 0, c: 0, d: scale, e: 0, f: 0 }),
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    gradients,
    drawImage,
    setTransform,
    rect,
    fillRect,
  };
}

function stubOffscreenCanvas() {
  const created: {
    width: number;
    height: number;
    ctx: ReturnType<typeof createRecordingContext>;
  }[] = [];

  class FakeOffscreenCanvas {
    readonly ctx = createRecordingContext(1);
    constructor(
      public width: number,
      public height: number,
    ) {
      created.push({ width, height, ctx: this.ctx });
    }
    getContext(kind: string) {
      return kind === "2d" ? this.ctx.ctx : null;
    }
  }

  vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
  return { created, FakeOffscreenCanvas };
}

afterEach(() => {
  clearItemFrameStampCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("drawItemFrame offscreen stamp cache", () => {
  test("renders one offscreen stamp and reuses it across repeated identical slots", () => {
    const { created } = stubOffscreenCanvas();
    const target = createRecordingContext(1);

    for (let i = 0; i < 6; i++) {
      drawItemFrame(
        { ctx: target.ctx },
        { x: 20 + i * 50, y: 40, w: 44, h: 44 },
        { rarity: "rare" },
      );
    }

    expect(created).toHaveLength(1);
    expect(created[0].width).toBe(64); // 44 + 2 * 10 pad
    expect(created[0].height).toBe(64);
    expect(created[0].ctx.gradients).toHaveBeenCalledTimes(3);
    expect(target.gradients).not.toHaveBeenCalled();
    expect(target.drawImage).toHaveBeenCalledTimes(6);
    expect(target.drawImage).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      10,
      30,
      64,
      64,
    );
    expect(target.drawImage).toHaveBeenNthCalledWith(
      6,
      expect.anything(),
      260,
      30,
      64,
      64,
    );
  });

  test("distinguishes cache entries by rarity, size, state, and HiDPI scale", () => {
    const { created } = stubOffscreenCanvas();
    const target1x = createRecordingContext(1);
    const target2x = createRecordingContext(2);

    const rect = { x: 10, y: 10, w: 48, h: 48 };
    const rarities: ItemRarity[] = [
      "common",
      "uncommon",
      "rare",
      "epic",
      "legendary",
    ];
    for (const rarity of rarities) {
      drawItemFrame({ ctx: target1x.ctx }, rect, { rarity });
    }
    expect(created).toHaveLength(5);

    // Distinct states each get their own stamp.
    drawItemFrame({ ctx: target1x.ctx }, rect, { rarity: "rare", empty: true });
    drawItemFrame({ ctx: target1x.ctx }, rect, {
      rarity: "rare",
      selected: true,
    });
    drawItemFrame({ ctx: target1x.ctx }, rect, {
      rarity: "rare",
      hovered: true,
    });
    drawItemFrame({ ctx: target1x.ctx }, rect, {
      rarity: "rare",
      focused: true,
    });
    drawItemFrame({ ctx: target1x.ctx }, rect, {
      rarity: "rare",
      disabled: true,
    });
    expect(created).toHaveLength(10);

    // Distinct dimensions get distinct stamps; sub-0.25 px jitter shares quantized key.
    drawItemFrame(
      { ctx: target1x.ctx },
      { x: 0, y: 0, w: 48.1, h: 48.1 },
      { rarity: "rare" },
    );
    expect(created).toHaveLength(10);
    drawItemFrame(
      { ctx: target1x.ctx },
      { x: 0, y: 0, w: 96, h: 48 },
      { rarity: "rare" },
    );
    expect(created).toHaveLength(11);

    // 2x HiDPI scale allocates 2x physical pixels while blitting identical logical bounds.
    drawItemFrame({ ctx: target2x.ctx }, rect, { rarity: "rare" });
    expect(created).toHaveLength(12);
    expect(created[11].width).toBe(136); // (48 + 20) * 2
    expect(created[11].height).toBe(136);
    expect(created[11].ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0);
    expect(target2x.drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      68,
      68,
    );

    // clearItemFrameStampCache forces fresh stamp creation.
    clearItemFrameStampCache();
    drawItemFrame({ ctx: target1x.ctx }, rect, { rarity: "rare" });
    expect(created).toHaveLength(13);
  });

  test("enforces bounded 128-entry LRU eviction", () => {
    const { created } = stubOffscreenCanvas();
    const target = createRecordingContext(1);

    // Fill cache to exact capacity (128 distinct widths).
    for (let i = 0; i < 128; i++) {
      drawItemFrame(
        { ctx: target.ctx },
        { x: 0, y: 0, w: 20 + i, h: 40 },
        { rarity: "common" },
      );
    }
    expect(created).toHaveLength(128);

    // Touch entry 0 (w = 20) so entry 1 (w = 21) becomes the LRU victim.
    drawItemFrame(
      { ctx: target.ctx },
      { x: 0, y: 0, w: 20, h: 40 },
      { rarity: "common" },
    );
    expect(created).toHaveLength(128);

    // Adding a 129th unique entry evicts w = 21.
    drawItemFrame(
      { ctx: target.ctx },
      { x: 0, y: 0, w: 200, h: 40 },
      { rarity: "common" },
    );
    expect(created).toHaveLength(129);

    // Entry 0 (w = 20) is still hot in cache.
    drawItemFrame(
      { ctx: target.ctx },
      { x: 0, y: 0, w: 20, h: 40 },
      { rarity: "common" },
    );
    expect(created).toHaveLength(129);

    // Entry 1 (w = 21) was evicted and must re-render.
    drawItemFrame(
      { ctx: target.ctx },
      { x: 0, y: 0, w: 21, h: 40 },
      { rarity: "common" },
    );
    expect(created).toHaveLength(130);
  });

  test("bypasses cache for animated selected frames and falls back cleanly without offscreen canvas", () => {
    const { created } = stubOffscreenCanvas();
    const target = createRecordingContext(1);

    drawItemFrame(
      { ctx: target.ctx },
      { x: 10, y: 10, w: 48, h: 48 },
      { rarity: "epic", selected: true, time: 1.25 },
    );
    expect(created).toHaveLength(0);
    expect(target.gradients).toHaveBeenCalledTimes(3);
    expect(target.drawImage).not.toHaveBeenCalled();

    // Without OffscreenCanvas or document, falls back directly to target context.
    vi.unstubAllGlobals();
    target.gradients.mockClear();
    drawItemFrame(
      { ctx: target.ctx },
      { x: 10, y: 10, w: 48, h: 48 },
      { rarity: "legendary" },
    );
    expect(target.gradients).toHaveBeenCalledTimes(3);
    expect(target.drawImage).not.toHaveBeenCalled();
  });
});

test.each([true, false])(
  "compatible bevel has a separate reusable stamp (empty %s)",
  (empty) => {
    const { created } = stubOffscreenCanvas();
    const target = createRecordingContext();
    const rect = { x: 2, y: 2, w: 72, h: 72 };
    for (const compatible of [false, true, true, false]) {
      drawItemFrame(target, rect, { rarity: "rare", empty, compatible });
    }
    expect(created).toHaveLength(2);
    const stamps = target.drawImage.mock.calls.map((c) => c[0]);
    expect(stamps[0]).toBe(stamps[3]);
    expect(stamps[1]).toBe(stamps[2]);
    expect(stamps[0]).not.toBe(stamps[1]);
  },
);

test("a Unique gun is epic, whatever old word its live id carries", () => {
  expect(itemRarity("legend-hr12-bailiff")).toBe("epic");
  expect(itemRarity("unique-aegis-tenon")).toBe("epic");
  expect(itemRarity("wardrobe-epic-any")).toBe("epic");
  expect(itemRarity("wardrobe-legend-any")).toBe("legendary");
});
