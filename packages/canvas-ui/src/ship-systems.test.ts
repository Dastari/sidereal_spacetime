import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createShipSystemsWindow, type ShipSystemsState } from "./ship-systems";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(width = 1024) {
  const actions = {
    power: vi.fn(),
    cover: vi.fn(),
    inspect: vi.fn(),
    close: vi.fn(),
  };
  const state: ShipSystemsState = {
    name: "Ship",
    status: "",
    ready: true,
    canInspect: true,
    pending: "",
    error: "",
    engines: [
      { id: "port", label: "Port main drive", connected: true, enabled: true },
      { id: "aft", label: "Aft drive", connected: false, enabled: false },
    ],
    budget: [{ label: "Mass", value: "41.0 t" }],
    issues: [],
    directoryKey: "ship1",
    directory: Array.from({ length: 7 }, (_, i) => ({
      id: "mount:" + i,
      name: "Engine " + i,
      group: "Mounts",
      status: "reading " + i,
      links: [],
      ports: [],
      details: ["detail " + i],
    })),
  };
  const view = createShipSystemsWindow(() => state, actions);
  const f = kitFixture(width, 768);
  const text = vi.spyOn(f.ui, "text");
  f.ui.draw = () => {
    text.mockClear();
    view.draw(f.ui);
  };
  f.paint();
  return {
    ...f,
    view,
    state,
    actions,
    words: () => text.mock.calls.map(([value]) => value),
  };
}

test("an inspected mount follows its identity across updates and clears on a ship change", () => {
  const f = setup();
  f.click("systems-tab-Mounts");
  expect(f.words()).toContain("detail 0");
  f.click("Engine 6");
  expect(f.words()).toContain("detail 6");
  expect(f.words()).not.toContain("detail 0");
  f.state.directory = [...f.state.directory!].reverse();
  f.paint();
  expect(f.words()).toContain("detail 6");
  f.state.directoryKey = "ship2";
  f.paint();
  expect(f.words()).toContain("41.0\u00a0t");
  expect(f.words()).not.toContain("detail 6");
  expect(f.actions.power).not.toHaveBeenCalled();
});

test("on a phone the details take the place of the list and Back returns to it", () => {
  const f = setup(390);
  f.click("systems-tab-Mounts");
  expect(f.words()).toContain("ENGINE 3");
  expect(f.words()).not.toContain("detail 0");
  f.click("Engine 3");
  expect(f.words()).toContain("detail 3");
  expect(f.words()).not.toContain("ENGINE 4");
  expect(f.view.close!()).toBe(true);
  f.paint();
  expect(f.words()).toContain("ENGINE 4");
  expect(f.view.close!()).toBe(false);
});

test("engine power is a switch that waits for the server and names nothing it cannot change", () => {
  const f = setup();
  f.click("power-port");
  expect(f.actions.power).toHaveBeenCalledExactlyOnceWith("port", false);
  expect(f.find("power-port").a11y?.checked).toBe(true);
  expect(f.find("power-aft").disabled).toBe(true);
  f.state.pending = "port";
  f.paint();
  expect(f.find("power-port").disabled).toBe(true);
});

test("the outside parts have a switch for each cover, and one that is not carried says where to get it", () => {
  const f = setup();
  expect(f.words()).not.toContain("COVERS");
  const cover = { kind: "engines", label: "Engine hoods", enabled: true };
  f.state.covers = [
    { ...cover, on: false, owned: true },
    { ...cover, kind: "dishes", label: "Dish hood", on: false, owned: false },
  ];
  f.paint();
  expect(f.words()).toContain("COVERS");
  expect(f.words()).toContain("None carried. Engine shops sell them.");
  expect(f.find("cover-dishes").disabled).toBe(true);
  f.click("cover-engines");
  expect(f.actions.cover).toHaveBeenCalledExactlyOnceWith("engines", true);
  f.state.pending = "cover:engines";
  f.paint();
  expect(f.find("cover-engines").disabled).toBe(true);
  f.state.pending = "";
  f.state.covers = [{ ...cover, on: true, owned: true }];
  f.paint();
  f.click("cover-engines");
  expect(f.actions.cover).toHaveBeenLastCalledWith("engines", false);
});

test("before the readings arrive only the loading note or the error shows", () => {
  const f = setup();
  Object.assign(f.state, { ready: false, directory: undefined });
  f.paint();
  expect(f.words()).toContain("Loading ship connections…");
  expect(f.has("systems-design-open")).toBe(false);
  f.state.error = "Ship systems are unavailable.";
  f.paint();
  expect(f.words()).toContain("Ship systems are unavailable.");
});

test("a brownout is named above the budget report", () => {
  const f = setup();
  expect(f.words()).not.toContain("Too little power");
  f.state.status = "All systems within budget";
  f.paint();
  expect(f.words()).toContain("All systems within budget");
  f.state.power = "Too little power · 612 kW of 210 kW";
  f.paint();
  expect(f.words()).toContain("Too little power");
  expect(f.words()).not.toContain("All systems within budget");
  // Its own problems still show beside it.
  f.state.status = "Outside catalogue budget: 1 error";
  f.paint();
  expect(f.words()).toContain("Outside catalogue budget: 1 error");
});
