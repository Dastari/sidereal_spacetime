import { describe, expect, it, vi } from "vitest";
import {
  drawGlassMedia,
  drawGlassMediaFrame,
  fitMediaRect,
  resolveGlassMediaStatus,
  type GlassMediaSource,
} from "./glass-media";
import type { CanvasUI } from "./toolkit";

function mockUi() {
  const drawImage = vi.fn();
  const fillRect = vi.fn();
  const strokeRect = vi.fn();
  const clip = vi.fn();
  const stroke = vi.fn();
  const text = vi.fn();
  const panel = vi.fn();
  const ctx = {
    globalAlpha: 1,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    textAlign: "left",
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip,
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke,
    fillRect,
    strokeRect,
    drawImage,
  };
  const ui = { ctx, text, panel } as unknown as CanvasUI;
  return {
    ui,
    ctx,
    drawImage,
    fillRect,
    strokeRect,
    clip,
    stroke,
    text,
    panel,
  };
}

describe("glass-media reusable image & preview hook primitives", () => {
  it("resolves empty, pending, ready and error statuses safely including incomplete or broken images", () => {
    expect(resolveGlassMediaStatus(null)).toBe("empty");
    expect(resolveGlassMediaStatus({})).toBe("empty");
    expect(
      resolveGlassMediaStatus({
        image: { complete: false, naturalWidth: 0, naturalHeight: 0 },
      }),
    ).toBe("pending");
    expect(
      resolveGlassMediaStatus({
        image: { complete: true, naturalWidth: 64, naturalHeight: 64 },
      }),
    ).toBe("ready");
    expect(
      resolveGlassMediaStatus({
        status: "ready",
        image: { complete: true, naturalWidth: 0, naturalHeight: 0 },
      }),
    ).toBe("error");
    expect(
      resolveGlassMediaStatus({
        status: "ready",
        image: { complete: false, naturalWidth: 0, naturalHeight: 0 },
      }),
    ).toBe("pending");
    expect(resolveGlassMediaStatus({ status: "error" })).toBe("error");
    expect(resolveGlassMediaStatus({ draw: () => {} })).toBe("ready");
  });

  it("fits wide and tall media deterministically in contain and cover modes", () => {
    const bounds = { x: 10, y: 20, w: 100, h: 100 };
    expect(fitMediaRect(bounds, 200, 100, "contain")).toEqual({
      x: 10,
      y: 45,
      w: 100,
      h: 50,
    });
    expect(fitMediaRect(bounds, 200, 100, "cover")).toEqual({
      x: -40,
      y: 20,
      w: 200,
      h: 100,
    });
    expect(fitMediaRect(bounds, 0, 100, "contain")).toEqual(bounds);
  });

  it("draws ready raster images (full and cropped), invokes opt-in draw hooks, and catches broken draws cleanly", () => {
    const { ui, drawImage, clip, text } = mockUi();
    const readyImg = { complete: true, naturalWidth: 128, naturalHeight: 64 };

    expect(
      drawGlassMedia(ui, { x: 0, y: 0, w: 64, h: 64 }, { image: readyImg }),
    ).toBe("ready");
    expect(clip).toHaveBeenCalled();
    expect(drawImage).toHaveBeenLastCalledWith(readyImg, 0, 16, 64, 32);

    expect(
      drawGlassMedia(
        ui,
        { x: 4, y: 4, w: 40, h: 40 },
        { image: readyImg, crop: { x: 16, y: 0, w: 32, h: 32 } },
      ),
    ).toBe("ready");
    expect(drawImage).toHaveBeenLastCalledWith(
      readyImg,
      16,
      0,
      32,
      32,
      4,
      4,
      40,
      40,
    );

    const hook = vi.fn();
    expect(
      drawGlassMedia(
        ui,
        { x: 10, y: 10, w: 50, h: 50 },
        { draw: hook, tone: "#00c2ff" },
        { padding: 5, reducedMotion: true },
      ),
    ).toBe("ready");
    expect(hook).toHaveBeenCalledWith(
      ui,
      { x: 15, y: 15, w: 40, h: 40 },
      expect.objectContaining({
        status: "ready",
        disabled: false,
        tone: "#00c2ff",
        reducedMotion: true,
      }),
    );

    // Throwing custom hook degrades safely to error state instead of throwing.
    const throwingHook: GlassMediaSource = {
      statusLabel: "Preview failed",
      draw: () => {
        throw new Error("boom");
      },
    };
    expect(
      drawGlassMedia(ui, { x: 0, y: 0, w: 100, h: 80 }, throwingHook),
    ).toBe("error");
    expect(text).toHaveBeenCalledWith(
      "Preview failed",
      expect.any(Number),
      expect.any(Number),
      11,
      expect.any(String),
      expect.any(Number),
    );

    // Throwing ctx.drawImage also degrades safely to error state.
    drawImage.mockImplementationOnce(() => {
      throw new Error("InvalidStateError");
    });
    expect(
      drawGlassMedia(ui, { x: 0, y: 0, w: 80, h: 60 }, { image: readyImg }),
    ).toBe("error");
  });

  it("renders pending, error, empty, disabled and narrow frames without clipping or throwing", () => {
    const { ui, ctx, fillRect, text, panel } = mockUi();

    expect(
      drawGlassMedia(
        ui,
        { x: 0, y: 0, w: 96, h: 64 },
        { status: "pending", statusLabel: "Syncing" },
        { disabled: true, reducedMotion: true },
      ),
    ).toBe("pending");
    expect(ctx.globalAlpha).toBe(0.45);
    expect(fillRect.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(text).toHaveBeenCalledWith(
      "Syncing",
      expect.any(Number),
      expect.any(Number),
      11,
      expect.any(String),
      expect.any(Number),
    );

    text.mockClear();
    // Narrow frame suppresses long status caption while preserving fallback glyph and title truncation.
    expect(
      drawGlassMediaFrame(
        ui,
        { x: 0, y: 0, w: 60, h: 60 },
        {
          status: "error",
          fallback: "!",
          statusLabel: "Should hide on narrow",
        },
        { title: "Very long narrow title", badge: "ERR" },
      ),
    ).toBe("error");
    expect(panel).toHaveBeenCalledOnce();
    expect(
      text.mock.calls.some((args) => args[0] === "Should hide on narrow"),
    ).toBe(false);

    // Tiny degenerate rect returns cleanly without drawing.
    expect(
      drawGlassMedia(ui, { x: 0, y: 0, w: 1, h: 1 }, { status: "empty" }),
    ).toBe("empty");
  });
});
