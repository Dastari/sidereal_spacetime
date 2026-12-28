import { afterEach, it, expect, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { pads } from "../../phone/play";
import { thumbButton } from "./thumb";
import { alarmRect, freeAlarmPlace, onPicture } from "../display/hud";
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("mirrors both thumb zones in the safe area", () => {
  const area = { x: 50, y: 10, w: 734, h: 350 };
  const right = pads(area, false, 1),
    left = pads(area, true, 1);
  expect(right.fire.x + left.fire.x + left.fire.w).toBe(834);
  expect(right.stick.x + left.stick.x).toBe(834);
});
it("cancels the hold on a short tap", () => {
  vi.useFakeTimers();
  const f = kitFixture(),
    tap = vi.fn(),
    hold = vi.fn();
  f.ui.draw = () =>
    thumbButton(
      f.ui,
      "pick",
      "Pick",
      "hand",
      { x: 10, y: 10, w: 65, h: 60 },
      tap,
      { hold },
    );
  f.paint();
  f.click("Pick");
  vi.advanceTimersByTime(500);
  expect(tap).toHaveBeenCalledOnce();
  expect(hold).not.toHaveBeenCalled();
});

it("is a round sign on the picture, with its word clear under it and the same room for a thumb", () => {
  const f = kitFixture(),
    text = vi.spyOn(f.ui, "text"),
    arcs = vi.fn(),
    r = { x: 10, y: 10, w: 60, h: 56 },
    tap = vi.fn(),
    draw = () => thumbButton(f.ui, "crouch", "Crouch", "arrow-down", r, tap);
  f.ui.ctx.roundRect = arcs;
  f.ui.draw = () => onPicture(f.ui, undefined, draw);
  f.paint();
  expect(f.ui.hits.find((h) => h.id === "crouch")?.rect).toEqual(r);
  const [, , side = 0, high = 0] = arcs.mock.calls[0]!,
    word = text.mock.calls.find(([said]) => said === "Crouch")!;
  expect(side).toBe(high);
  // The letters begin a little below their line, and the disc ends before it.
  expect(word[2]).toBeGreaterThan(r.y + high);
  f.click("Crouch");
  expect(tap).toHaveBeenCalledOnce();
});
it("an alarm gives way to a target, stays where it is while that is free, and never leaves for good", () => {
  const { ui } = kitFixture(844, 390),
    alarm = { icon: "missile", text: "2 missiles incoming" } as const,
    places = [
      { x: 110, y: 68, from: "left" },
      { x: 796, y: 70, from: "right" },
    ] as const,
    [first, second] = places.map((at) => alarmRect(ui, alarm, at)),
    at = (taken: (typeof first)[], now = 0) =>
      freeAlarmPlace(ui, alarm, places, taken as never, now);
  expect(at([])).toBe(0);
  expect(at([first])).toBe(1);
  expect(at([], 1)).toBe(1);
  expect(at([second], 1)).toBe(0);
  expect(at([first, second], 1)).toBe(0);
});
