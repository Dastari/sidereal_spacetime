import { expect, test } from "vitest";
import { WindowStack } from "./windows";
test("floating windows focus independently and close only the selected window", () => {
  const windows = new WindowStack();
  windows.open("inventory", { x: 50, y: 80, w: 460, h: 500 });
  windows.open("character", { x: 20, y: 80, w: 300, h: 480 });
  windows.open("crate", { x: 280, y: 100, w: 330, h: 440 });
  expect(windows.at(300, 120)?.id).toBe("crate");
  windows.focus("inventory");
  expect(windows.at(300, 120)?.id).toBe("inventory");
  windows.close("inventory");
  expect(windows.windows.map((w) => w.id)).toEqual(["character", "crate"]);
  windows.open("character", { x: 0, y: 0, w: 10, h: 10 });
  expect(windows.windows).toHaveLength(2);
  expect(windows.windows[1].rect.w).toBe(300);
});
test("moving one window cannot move its neighbor and resize clamps every titlebar", () => {
  const windows = new WindowStack();
  windows.open("inventory", { x: 50, y: 80, w: 460, h: 500 });
  windows.open("crate", { x: 600, y: 100, w: 330, h: 440 });
  windows.move("inventory", -2000, 3000, 1280, 720);
  expect(windows.windows[0].rect.x).toBe(8);
  expect(windows.windows[0].rect.y).toBe(204);
  expect(windows.windows[1].rect.x).toBe(600);
  windows.clamp(390, 400);
  for (const w of windows.windows) {
    expect(w.rect.x).toBeGreaterThanOrEqual(8);
    expect(w.rect.y).toBeGreaterThanOrEqual(64);
    expect(w.rect.x + w.rect.w).toBeLessThanOrEqual(382);
    expect(w.rect.y + w.rect.h).toBeLessThanOrEqual(384);
  }
  windows.clamp(1280, 900);
  expect(windows.windows.map((w) => [w.rect.w, w.rect.h])).toEqual([
    [460, 500],
    [330, 440],
  ]);
});

test("shared floating windows tile in opening order independently of focus and preserve manual placement", () => {
  const canvas = {};
  const player = new WindowStack(canvas);
  const tools = new WindowStack(canvas);
  const rect = { x: 0, y: 64, w: 420, h: 420 };
  player.open("bag", { ...rect });
  tools.open("diagnostics", { ...rect });
  player.open("sheet", { ...rect });
  player.focus("bag");
  player.clamp(1600, 900);
  expect(player.windows.map((w) => w.rect.x)).toEqual([876, 8]);
  expect(tools.windows[0].rect.x).toBe(442);
  tools.move("diagnostics", 100, 42, 1600, 900);
  player.clamp(1600, 900);
  expect(player.windows[0].rect.x).toBe(876);
  tools.move("diagnostics", -100, 0, 1600, 900);
  player.close("sheet");
  player.open("locker", { ...rect });
  player.clamp(1600, 900);
  expect(tools.windows[0].rect).toMatchObject({ x: 442, y: 106 });
  expect(player.windows.at(-1)?.rect.x).toBe(876);
  const other = new WindowStack({});
  other.open("isolated", { ...rect });
  other.clamp(1600, 900);
  expect(other.windows[0].rect.x).toBe(8);
});

test("window stack helpers inspect, cycle focus, and clamp inside bounded workspaces", () => {
  const stack = new WindowStack();
  const bounds = { x: 40, y: 60, w: 720, h: 460 };
  stack.open("a", { x: 0, y: 0, w: 300, h: 240 });
  stack.open("b", { x: 0, y: 0, w: 300, h: 240 });
  stack.open("c", { x: 0, y: 0, w: 300, h: 240 });
  expect(stack.top()?.id).toBe("c");
  expect(stack.has("b")).toBe(true);
  expect(stack.isFocused("c")).toBe(true);
  expect(stack.cycle(1)?.id).toBe("a");
  expect(stack.cycle(-1)?.id).toBe("c");

  stack.move("c", 2000, 2000, 1280, 720, bounds);
  const c = stack.get("c")!;
  expect(c.rect.x).toBeGreaterThanOrEqual(bounds.x + 8);
  expect(c.rect.y).toBeGreaterThanOrEqual(bounds.y + 8);
  expect(c.rect.x + c.rect.w).toBeLessThanOrEqual(bounds.x + bounds.w - 8);
  expect(c.rect.y + c.rect.h).toBeLessThanOrEqual(bounds.y + bounds.h - 8);
});

test("a window stays where it is when its neighbour closes", () => {
  const stack = new WindowStack({});
  const rect = { x: 0, y: 64, w: 440, h: 420 };
  const x = (id: string) => stack.get(id)!.rect.x;
  stack.open("locker", { ...rect });
  stack.open("inventory", { ...rect });
  stack.clamp(1280, 720);
  stack.close("locker");
  stack.clamp(1280, 720);
  expect(x("inventory")).toBe(462);
  // The next one takes the free place; one too wide for it moves the first aside.
  stack.open("crate", { ...rect });
  stack.clamp(1280, 720);
  expect([x("crate"), x("inventory")]).toEqual([8, 462]);
  stack.close("crate");
  stack.open("wide", { ...rect, w: 620 });
  stack.clamp(1280, 720);
  expect([x("inventory"), x("wide")]).toEqual([8, 462]);
});
