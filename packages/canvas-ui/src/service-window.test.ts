import { expect, it, vi } from "vitest";
import { drawServiceChoice } from "./service-window";
import type { CanvasUI } from "./toolkit";
it.each([188, 276, 386])(
  "keeps the labelled choice and action together at %i px",
  (w) => {
    const button = vi.fn(),
      text = vi.fn();
    const r = { x: 22, y: 10, w, h: 64 };
    const choice = {
      id: "locker",
      text: "Storage",
      badge: "Wall",
      detail: "12 slots",
      run: vi.fn(),
    };
    drawServiceChoice({ button, text } as unknown as CanvasUI, r, choice);
    expect(button).toHaveBeenCalledExactlyOnceWith(
      "locker",
      "",
      r,
      choice.run,
      expect.objectContaining({ description: "Storage. Wall. 12 slots" }),
    );
    for (const [, x, y, size, , width] of text.mock.calls) {
      expect(x + width).toBeLessThanOrEqual(r.x + w);
      expect(y + size).toBeLessThanOrEqual(r.y + r.h);
    }
    button.mock.calls[0][3]();
    expect(choice.run).toHaveBeenCalledOnce();
  },
);
