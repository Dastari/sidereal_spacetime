import { describe, expect, it } from "vitest";
import { actionBarRect } from "./action-bar";
import { overlaps, type Rect } from "./layout";
import { WindowStack } from "./windows";
import {
  besidePerson,
  placeWindow,
  setWorkArea,
  workArea,
  type WorkArea,
} from "./work-area";
import { youRect } from "./you";

const SCREENS = [
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2744, 986],
  [3440, 1440],
] as const;
/** The screen of somebody with a job, a line of news, the bar and their health. */
function screen(width: number, height: number) {
  const canvas = {},
    taken = {
      job: { x: width - 276, y: 66, w: 260, h: 60 },
      news: { x: width - 278, y: height - 118, w: 260, h: 104 },
      bar: actionBarRect(width, height),
      health: youRect(height),
    };
  setWorkArea(canvas, { width, height, taken: Object.values(taken) });
  return { canvas, taken, area: workArea(canvas)! };
}
const person = ({ width, height }: WorkArea): Rect => ({
  ...{ x: width / 2 - 60, y: 64 },
  ...{ w: 120, h: height - 64 },
});
const clear = (r: Rect, area: WorkArea) => {
  for (const other of area.taken) expect(overlaps(r, other)).toBe(false);
  expect(r.x).toBeGreaterThanOrEqual(8);
  expect(r.x + r.w).toBeLessThanOrEqual(area.width - 8);
};

describe.each(SCREENS)("at %i x %i", (width, height) => {
  it("has the bag left and the crate right of the person, and covers nothing in use", () => {
    const { canvas, area } = screen(width, height),
      stack = new WindowStack(canvas),
      size = { x: 8, y: 64, w: 620, h: 640 };
    stack.open("crate", { ...size }, 400, undefined, "right");
    stack.open(
      "inventory",
      { ...size, w: 440, h: 566 },
      400,
      undefined,
      "left",
    );
    stack.clamp(width, height);
    const [crate, bag] = ["crate", "inventory"].map((id) => stack.get(id)!);
    for (const { rect } of [crate!, bag!]) {
      clear(rect, area);
      expect(overlaps(rect, person(area))).toBe(false);
      // Enough of it to work with.
      expect(rect.h).toBeGreaterThan(400);
    }
    expect(bag!.rect.x).toBeLessThan(width / 2);
    expect(crate!.rect.x).toBeGreaterThan(width / 2);
    expect(crate!.rect.y).toBe(bag!.rect.y);

    // What the player moves stays there, and the other one does not make way.
    const still = { ...bag!.rect };
    stack.move("crate", -200, 40, width, height);
    expect(bag!.rect).toEqual(still);
    const { x, y } = crate!.rect;
    stack.close("inventory");
    stack.clamp(width, height);
    expect(crate!.rect).toMatchObject({ x, y });
  });

  it("has one window beside the person, a wide one in the middle, the next one on the other side", () => {
    const { area } = screen(width, height),
      first = placeWindow(area, { w: 460, h: 600, least: 300, side: "right" });
    clear(first, area);
    expect(overlaps(first, person(area))).toBe(false);
    area.windows.push(first);
    const second = placeWindow(area, {
      ...{ w: 560, h: 520, least: 300 },
      side: "right",
    });
    clear(second, area);
    expect(overlaps(second, first)).toBe(false);
    expect(overlaps(second, person(area))).toBe(false);
    const menu = placeWindow(area, { w: 880, h: 660, least: 340 });
    clear(menu, area);
    expect(menu.w).toBe(880);
  });
});

it("opens a window again where the player has put it, and never two on one place", () => {
  const { canvas } = screen(1920, 1080),
    open = (stack: WindowStack, id: string) => {
      stack.open(
        id,
        { x: 8, y: 64, w: 440, h: 500 },
        400,
        undefined,
        id === "inventory" ? "left" : "right",
      );
      stack.clamp(1920, 1080);
      return stack.get(id)!.rect;
    },
    stack = new WindowStack(canvas);
  const first = { ...open(stack, "crate-1") };
  stack.move("crate-1", 300, 90, 1920, 1080);
  const put = { ...stack.get("crate-1")!.rect };
  expect(put.x).toBe(first.x + 300);
  stack.close("crate-1");
  // The next crate as well, the bag has a place of its own.
  expect(open(stack, "crate-2")).toMatchObject({ x: put.x, y: put.y });
  expect(open(stack, "crate-3").x).not.toBe(put.x);
  expect(open(stack, "inventory").x).toBeLessThan(960);
  // On a smaller screen it is still inside.
  const small = screen(1280, 720),
    again = new WindowStack(small.canvas);
  again.open(
    "crate-4",
    { x: 8, y: 64, w: 440, h: 500 },
    400,
    undefined,
    "right",
  );
  again.clamp(1280, 720);
  const { x, w } = again.get("crate-4")!.rect;
  expect(x + w).toBeLessThanOrEqual(1272);
});

it("opens a crate that had to be narrow as narrow again, at the same place", () => {
  const { canvas } = screen(1280, 720),
    stack = new WindowStack(canvas),
    open = () => {
      stack.open("crate", { ...at, w: 812, h: 640 }, 400, undefined, "right");
      stack.open(
        "inventory",
        { ...at, w: 440, h: 500 },
        400,
        undefined,
        "left",
      );
      stack.clamp(1280, 720);
      return { ...stack.get("crate")!.rect };
    },
    at = { x: 8, y: 64 };
  expect(open().w).toBeLessThan(600);
  stack.move("crate", -80, 0, 1280, 720);
  const { x, y, w } = stack.get("crate")!.rect;
  stack.close("crate");
  stack.close("inventory");
  expect(open()).toMatchObject({ x, y, w });
});

it("gives up the job before the health where a window needs the room", () => {
  const width = 1280,
    height = 600,
    { canvas, taken } = screen(width, height);
  setWorkArea(canvas, {
    ...{ width, height },
    taken: [{ ...taken.job, h: 260 }, taken.health],
  });
  const wide = placeWindow(workArea(canvas)!, { w: 1200, h: 660, least: 900 });
  expect(overlaps(wide, taken.health)).toBe(false);
  expect(wide.y).toBeLessThan(taken.job.y + 260);
});

it("lays more windows than fit beside the person in a row, still clear of the health", () => {
  const { canvas, taken, area } = screen(1440, 900),
    panes = [
      { w: 440, h: 500, least: 400, side: "left" as const },
      { w: 620, h: 500, least: 400, side: "right" as const },
      { w: 620, h: 500, least: 400, side: "right" as const },
    ],
    stack = new WindowStack(canvas);
  expect(besidePerson(area, panes)).toBeUndefined();
  for (const [i, p] of panes.entries())
    stack.open(
      String(i),
      { x: 0, y: 0, w: p.w, h: p.h },
      p.least,
      undefined,
      p.side,
    );
  stack.clamp(1440, 900);
  for (const { rect } of stack.windows)
    expect(overlaps(rect, taken.health)).toBe(false);
});

it("has no such area on a small screen", () => {
  const canvas = {};
  setWorkArea(canvas, { width: 960, height: 700, taken: [] });
  expect(workArea(canvas)).toBeUndefined();
});
