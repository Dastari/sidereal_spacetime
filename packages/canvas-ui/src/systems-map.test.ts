import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import type { ShipSystemsState } from "./ship-systems";
import { createSystemsMapView, mapLines, type SystemsMap } from "./systems-map";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const base = { from: "a", to: "b", points: [] };
const map: SystemsMap = {
  locations: new Map([
    ["a", [0, 0]],
    ["b", [0, 0]],
  ]),
  thermal: new Map(),
  hulls: [],
  walls: [],
  skipped: 0,
  planned: [{ ...base, channel: "fuel" }],
  installed: [
    { ...base, channel: "fluid" },
    { ...base, channel: "signal" },
    { ...base, channel: "power" },
  ],
};
test("only display rated heat, keep common fluid distinct from proposed fuel or coolant", () => {
  expect(mapLines(map, "Plan", "fuel").map((l) => l.channel)).toEqual(["fuel"]);
  expect(mapLines(map, "Plan", "coolant")).toEqual([]);
  for (const key of ["fuel", "coolant"])
    expect(mapLines(map, "Installed", key).map((l) => l.channel)).toEqual([
      "fluid",
    ]);
  expect(mapLines(map, "Installed", "data")[0].channel).toBe("signal");
  expect(mapLines(map, "Heat", "power")).toEqual([]);
});

const rows = ["a", "b"].map((id) => ({
  id,
  name: "Part " + id,
  group: "Logic" as const,
  status: "idle",
  details: [],
  ports: [],
  links: [],
  buttonId: id === "b" ? "local" : undefined,
}));
function open(width = 1150, height = 750, model = map) {
  const f = kitFixture(width, height);
  const view = createSystemsMapView(f.ui);
  const press = vi.fn(),
    back = vi.fn(),
    edit = vi.fn();
  const state = { name: "Ship", canInspect: true } as ShipSystemsState;
  f.ui.modal = true;
  f.ui.draw = () => void view.draw(state, model, rows, back, press, edit);
  f.paint();
  const over = (name: string) => {
    const { x, y, w, h } = f.find(name).rect;
    f.pointer("pointermove", x + w / 2, y + h / 2);
    f.paint();
  };
  const chosen = (id: string) => f.find(id).a11y?.selected;
  return { f, over, chosen, press, back, edit };
}
test("hover previews both ways, a press keeps it, and a run leads to its other end", () => {
  const { f, over, chosen, press, back, edit } = open();
  // Two parts in one place stand apart, so both can be pressed.
  expect(f.find("node-a").rect).not.toEqual(f.find("node-b").rect);
  expect(chosen("node-a")).toBe(true);
  over("map-rows:b");
  expect(chosen("node-b")).toBe(true);
  // The details stay with the pressed part.
  expect(f.has("local-panel-local")).toBe(false);
  f.click("trace-a-0-b");
  f.click("local-panel-local");
  expect(press).toHaveBeenCalledWith("local");
  f.click("map-Plan");
  expect(f.has("local-panel-local")).toBe(false);
  f.click("node-a");
  expect(chosen("node-a")).toBe(true);
  expect(f.has("trace-a-0-b")).toBe(false);
  f.click("map-fuel");
  expect(f.has("trace-a-0-b")).toBe(true);
  // One service is always shown.
  f.click("map-fuel");
  expect(f.has("trace-a-0-b")).toBe(true);
  f.click("map-Heat");
  expect(f.has("trace-a-0-b")).toBe(false);
  f.click("map-edit");
  expect(edit).toHaveBeenCalledOnce();
  f.click("ship-map-close");
  expect(back).toHaveBeenCalledOnce();
});
test("an upright phone shows the parts or the details, and survives a ship without a plan", () => {
  const { f } = open(390, 844);
  expect(f.has("map-rows:b")).toBe(true);
  expect(f.has("trace-a-0-b")).toBe(false);
  f.click("node-b");
  expect(f.has("local-panel-local")).toBe(true);
  expect(f.has("map-rows:b")).toBe(false);
  f.click("map-pane-components");
  expect(f.has("map-rows:a")).toBe(true);
  for (const { id, rect } of f.ui.hits)
    if (rect.x < 0 || rect.x + rect.w > 390)
      throw new Error(`${id} leaves the screen`);
  const none = open(844, 390, { ...map, locations: new Map(), installed: [] });
  expect(none.f.has("node-a")).toBe(false);
  expect(none.f.has("map-rows:a")).toBe(true);
});

test("a part without a known place does not hide the others", () => {
  const { f } = open(1150, 750, {
    ...map,
    locations: new Map([
      ["a", [2, 3]],
      ["b", [NaN, NaN]],
    ]),
    hulls: [
      {
        loops: [
          [
            [0, 0],
            [8, 0],
            [8, 6],
          ],
        ],
        plate: false,
      },
    ],
  });
  const { x, y } = f.find("node-a").rect;
  expect(Number.isFinite(x + y)).toBe(true);
  expect(f.has("node-b")).toBe(false);
});
