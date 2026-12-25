import { expect, it } from "vitest";
import { contextNoticeArea } from "./context-notice";

it("stands in the middle, and beside the list of jobs when that reaches there", () => {
  const apart = (width: number, listX: number, panelX = 0) => {
    const { x, w } = contextNoticeArea(width, listX, panelX);
    return x >= Math.max(12, panelX) && x + w < listX;
  };
  expect(contextNoticeArea(1280, 1004, 0)).toEqual({ x: 425, w: 430 });
  // The navigation stands at the right edge, so the list begins at 728.
  expect(apart(1280, 728)).toBe(true);
  expect(apart(1280, 728, 306)).toBe(true);
  expect(apart(800, 568)).toBe(true);
  // A phone: no room beside it.
  expect(contextNoticeArea(390, 158, 0)).toEqual({ x: 12, w: 366 });
});
