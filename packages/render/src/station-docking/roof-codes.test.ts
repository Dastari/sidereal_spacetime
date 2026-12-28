import { expect, it, vi } from "vitest";
import { CODE_FONT, paintRoofCodes } from "./roof-codes";

it("uploads the berth lettering only once with a ready font", () => {
  const paint = vi.fn(),
    load = vi.fn(),
    check = vi.fn(() => true);
  paintRoofCodes({ check, load }, "GATE A", paint, () => false);
  expect(check).toHaveBeenCalledWith(CODE_FONT, "GATE A");
  expect(load).not.toHaveBeenCalled();
  expect(paint).toHaveBeenCalledTimes(1);
});

it("only replaces fallback lettering when a face arrives on a live mesh", async () => {
  for (const state of ["loaded", "missing", "failed", "gone"]) {
    const paint = vi.fn(),
      load = vi.fn(async () => {
        if (state === "failed") throw Error("unavailable");
        return state === "missing" ? [] : [{} as FontFace];
      });
    let disposed = false;
    paintRoofCodes({ check: () => false, load }, "HOLD", paint, () => disposed);
    expect(paint).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(CODE_FONT, "HOLD");
    disposed = state === "gone";
    await Promise.resolve();
    expect(paint).toHaveBeenCalledTimes(state === "loaded" ? 2 : 1);
  }
});
