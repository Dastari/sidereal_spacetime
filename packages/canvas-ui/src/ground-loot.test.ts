import { afterEach, expect, it, vi } from "vitest";
import { drawGroundLoot } from "./ground-loot";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const row = (id: string, x: number, reachable = true) => ({
  id,
  definitionId: "scanner",
  x,
  y: 300,
  localX: 0,
  localY: 0,
  reachable,
});
function mount(touch: boolean, pending = false) {
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
    },
  );
  const f = kitFixture(900, 700);
  if (touch) f.ui.pointerType = "touch";
  const pickup = vi.fn();
  f.ui.draw = () =>
    drawGroundLoot(
      f.ui,
      [row("near", 250), row("far", 600, false)],
      pickup,
      pending,
    );
  f.paint();
  return { ...f, pickup };
}

it("gives a finger a full target and a mouse a slim label", () => {
  expect(mount(true).find("ground-pickup-near").rect.h).toBe(44);
  expect(mount(false).find("ground-pickup-near").rect.h).toBe(28);
});

it("picks up what is in reach and says to move closer to the rest", () => {
  const f = mount(false);
  f.click("ground-pickup-far");
  expect(f.pickup).not.toHaveBeenCalled();
  expect(f.find("ground-pickup-far").label).toContain("move closer");
  f.click("ground-pickup-near");
  expect(f.pickup).toHaveBeenCalledExactlyOnceWith("near");
  const waiting = mount(false, true);
  waiting.click("ground-pickup-near");
  expect(waiting.pickup).not.toHaveBeenCalled();
});

it("shows the item card for a mouse, and never leaves one behind after a tap", () => {
  const written = (f: ReturnType<typeof mount>, pointerType: string) => {
    const spy = vi.spyOn(f.ui, "text");
    const { x, y } = f.find("ground-pickup-near").rect;
    f.pointer("pointermove", x + 5, y + 14, { pointerType });
    f.paint();
    return spy.mock.calls.map(([text]) => text).join(" ");
  };
  expect(written(mount(false), "mouse")).toContain("handheld survey");
  expect(written(mount(true), "touch")).not.toContain("handheld survey");
});
