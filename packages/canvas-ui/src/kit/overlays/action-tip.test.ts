import { afterEach, expect, test, vi } from "vitest";
import type { Rect } from "../../layout";
import { kitFixture } from "../test-fixture";
import {
  type ActionTipProps,
  type ActionTipRow,
  drawActionTip,
  placeActionTip,
} from "./action-tip";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const screen = { x: 0, y: 0, w: 960, h: 640 },
  size = { w: 200, h: 90 };
const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (r: Rect, s: Rect = screen) =>
  r.x >= s.x && r.y >= s.y && r.x + r.w <= s.x + s.w && r.y + r.h <= s.y + s.h;
const box = (x: number, y: number, w = 40, h = 40): Rect => ({
  x: x - w / 2,
  y: y - h / 2,
  w,
  h,
});

test("beside the object, inside the screen, wherever the object is", () => {
  for (let x = 30; x < 960; x += 60)
    for (let y = 30; y < 640; y += 60) {
      const object = box(x, y),
        { rect } = placeActionTip(object, size, screen)!;
      expect(inside(rect), `${x} ${y}`).toBe(true);
      expect(overlaps(rect, object), `${x} ${y}`).toBe(false);
    }
});
test("not over the character who stands beside it", () => {
  for (const [dx, dy] of [
    [70, 0],
    [-70, 0],
    [0, 70],
    [0, -70],
  ]) {
    const object = box(480, 320),
      character = box(480 + dx!, 320 + dy!, 60, 90),
      { rect } = placeActionTip(object, size, screen, [character])!;
    expect(overlaps(rect, character), `${dx} ${dy}`).toBe(false);
  }
});
test("it keeps its side while the object crosses the screen", () => {
  let side: "top" | "bottom" | "left" | "right" | undefined,
    turns = 0;
  for (let i = 0; i <= 200; i++) {
    const placed = placeActionTip(
      box(60 + i * 4.2, 300 + Math.sin(i) * 6),
      size,
      screen,
      [box(480, 320, 60, 90)],
      side,
    )!;
    if (side && placed.side !== side) turns++;
    side = placed.side;
  }
  expect(turns).toBeLessThanOrEqual(2);
});
test("a thing that fills the screen counts by its middle", () => {
  const { rect } = placeActionTip(box(480, 320, 900, 600), size, screen)!;
  expect(inside(rect)).toBe(true);
  expect(rect.x).toBeLessThan(620);
});
test("nothing for what is not in the picture", () => {
  expect(placeActionTip(box(-40, 300), size, screen)).toBeUndefined();
  expect(placeActionTip(box(NaN, 300), size, screen)).toBeUndefined();
});

const rows: ActionTipRow[] = [
  { id: "sit", label: "Sit down", allowed: false, why: "Stand up first" },
  { id: "stand", label: "Stand up", key: "E", allowed: true },
  { id: "look", label: "Look", allowed: true },
];
function tip(props: Partial<ActionTipProps> = {}) {
  const chosen: string[] = [],
    f = kitFixture(screen.w, screen.h),
    text = vi.spyOn(f.ui, "text");
  let covered: Rect | undefined;
  f.ui.draw = () => {
    covered = drawActionTip(f.ui, "tip", {
      anchor: box(300, 300),
      name: "Chair",
      rows,
      choose: (id) => chosen.push(id),
      ...props,
    });
  };
  f.paint();
  return { ...f, chosen, text, covered: () => covered };
}
test("possible rows are pressed, grey ones say why and do nothing", () => {
  const f = tip();
  expect(f.find("tip-sit")).toMatchObject({
    disabled: true,
    a11y: { label: "Sit down", description: "Stand up first" },
  });
  f.click("tip-sit");
  expect(f.chosen).toEqual([]);
  f.click("tip-stand");
  f.click("tip-look");
  expect(f.chosen).toEqual(["stand", "look"]);
});
test("unasked, it shows only the first possible action", () => {
  const f = tip({ brief: true });
  expect(f.has("tip-stand")).toBe(true);
  expect(f.has("tip-sit")).toBe(false);
  expect(f.has("tip-look")).toBe(false);
  expect(f.covered()!.h).toBeLessThan(40);
});
test("with a weapon raised the clicks go through it", () => {
  const f = tip({ passive: true });
  expect(f.covered()).toBeDefined();
  expect(f.ui.hits.filter((h) => h.id.startsWith("tip-"))).toEqual([]);
  expect(f.ui.hasOverlay()).toBe(false);
});
test("an object that offers nothing has no tooltip, or only its name", () => {
  expect(tip({ rows: [] }).covered()).toBeUndefined();
  const { covered } = tip({ rows: [], named: true });
  expect(covered()!.h).toBeLessThan(tip().covered()!.h);
});
test("without its object in the picture it stands where it is told to", () => {
  const dock = { x: 700, y: 580, w: 220, h: 40 };
  for (const anchor of [undefined, box(-200, 300)]) {
    const at = tip({ anchor, dock, brief: true }).covered()!;
    expect([at.x + at.w, at.y + at.h]).toEqual([920, 620]);
    expect(tip({ anchor, brief: true }).covered()).toBeUndefined();
  }
  // Beside its object it does not need the other place.
  expect(tip({ dock, brief: true }).covered()!.x).toBeLessThan(600);
});
test("who one deals with stands under the name, only when asked", () => {
  const note = "Cook, Food terrace",
    said = (props: Partial<ActionTipProps>) => {
      const f = tip({ name: "Delfina Nyman", ...props });
      return {
        h: f.covered()!.h,
        words: f.text.mock.calls.map(([words]) => words),
      };
    };
  const asked = said({ note });
  expect(asked.words).toContain(note);
  expect(asked.h).toBeGreaterThan(said({}).h);
  const close = said({ note, brief: true });
  expect(close.words).not.toContain(note);
  expect(close.h).toBe(said({ brief: true }).h);
});
