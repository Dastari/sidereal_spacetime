import { afterEach, expect, test, vi } from "vitest";
import { createContextNotice, type ContextNotice } from "./context-notice";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const area = { x: 12, y: 64, w: 600 };
const open: ContextNotice = {
  title: "Outer hatch open",
  lines: ["Walk out."],
  seconds: 5,
};

test("a passing notice goes after its time and comes back when it is news again", () => {
  const { ui } = kitFixture(624, 400);
  const wake = vi.spyOn(ui, "wake");
  const notice = createContextNotice(ui);
  expect(notice.draw(open, area, 1000)).toMatchObject({ x: 97, w: 430, h: 72 });
  // The view is drawn again when it has to go, also if nothing else moves.
  expect(wake).toHaveBeenLastCalledWith(5000);
  // The same notice arrives as a new object with every frame.
  expect(notice.draw({ ...open }, area, 5900)).toBeDefined();
  expect(notice.draw({ ...open }, area, 6000)).toBeUndefined();
  expect(notice.draw({ ...open }, area, 60_000)).toBeUndefined();
  expect(notice.draw(undefined, area, 61_000)).toBeUndefined();
  expect(notice.draw(open, area, 62_000)).toBeDefined();
});

test("a notice without a time stays, and one after it gets its full time", () => {
  const { ui } = kitFixture(320, 400);
  const notice = createContextNotice(ui);
  const blocked = { title: "Outer hatch blocked", lines: ["Step clear."] };
  const small = { x: 12, y: 64, w: 296 };
  expect(notice.draw(blocked, small, 0)?.w).toBe(296);
  expect(notice.draw(blocked, small, 600_000)).toBeDefined();
  expect(notice.draw(open, small, 604_000)).toBeDefined();
  expect(notice.draw(open, small, 608_900)).toBeDefined();
  expect(notice.draw(open, small, 609_000)).toBeUndefined();
});
