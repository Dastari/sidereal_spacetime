import { afterEach, expect, test, vi } from "vitest";
import { sampleFittings } from "./fittings-gallery";
import { createFittingsWindow } from "./fittings-window";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(width = 1024) {
  const sample = sampleFittings(() => {}),
    view = createFittingsWindow(sample.read, sample.actions),
    f = kitFixture(width, 768),
    text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    text.mockClear();
    view.draw(f.ui);
  };
  f.paint();
  return {
    ...f,
    ...{ view, read: sample.read },
    words: () => text.mock.calls.map(([value]) => value).join(" "),
  };
}
const doors = (f: ReturnType<typeof setup>, id: string) =>
  f.read().buttons.find((b) => b.id === id)?.doors;

test("a button on the plan shows its doors, and a tick changes them", () => {
  const f = setup();
  f.click("fittings-on-galley");
  f.click("fittings-door-galley-hall");
  expect(doors(f, "galley")).toEqual([]);
  // The airlock keeps its door.
  f.click("fittings-door-hall-lock");
  expect(doors(f, "galley")).toEqual([]);
  f.click("fittings-undo");
  expect(doors(f, "galley")).toEqual(["galley-hall"]);
  f.click("fittings-take");
  expect(doors(f, "galley")).toBeUndefined();
  expect(f.words()).toContain("Add a button");
});
test("the airlock button explains why it cannot be changed", () => {
  const f = setup();
  f.click("fittings-on-lock");
  expect(f.words()).toContain("belongs to the airlock");
  expect(f.has("fittings-take")).toBe(false);
});
test("Escape first leaves what is in the hand, then the choice, then the window", () => {
  const f = setup();
  f.click("fittings-on-galley");
  f.click("fittings-move");
  expect(f.words()).toContain("Press a wall");
  expect([1, 2, 3].map(() => f.view.close?.())).toEqual([true, true, false]);
});
test("skylights are turned and taken out on their own page", () => {
  const f = setup();
  f.click("fittings-page-Skylights");
  f.click("fittings-map-area-roof");
  f.click("fittings-turn");
  expect(f.read().skylights[0]!.box).toEqual([1, 4, 4, 6]);
  f.click("fittings-take");
  expect(f.read().skylights).toEqual([]);
});
