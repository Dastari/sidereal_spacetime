import { expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createShipSystemsWindow, type ShipSystemsState } from "./ship-systems";

test("Ship systems Hull tab repairs damaged spots in reach and Mounts tab fits/removes parts without raw IDs", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
  const textSpy = vi.spyOn(ui, "text");
  const repairVoxel = vi.fn();
  const socketPart = vi.fn();
  const unsocketPart = vi.fn();

  const state: ShipSystemsState = {
    ready: true,
    name: "Wren",
    status: "Within budget",
    error: "",
    pending: "",
    budget: [],
    issues: [],
    engines: [],
    canInspect: false,
    directoryKey: "k1",
    directory: [
      {
        id: "hull:ship-1:0:12:4:16",
        group: "Hull",
        name: "Hull, bridge, port side",
        status: "1.5 m",
        details: [],
        links: [],
        ports: [],
        hullRepair: {
          spotId: "ship-1:0:12:4:16",
          deckIndex: 0,
          integrity: 0.45,
          distanceM: 1.5,
          reachM: 4,
          inReach: true,
          materialNote: "1 PATCH KIT · YOU HAVE 3",
        },
      },
      {
        id: "mount:aux-bat-1",
        group: "Mounts",
        name: "Auxiliary Power Bay",
        status: "Empty frame",
        details: [],
        links: [],
        ports: [],
        mountFit: {
          mountId: "aux-bat-1",
          deckId: "deck-1",
          frameKind: "interior.sm",
          frameLabel: "Small interior mount",
          frameInstalled: true,
          canEdit: true,
          bagParts: [
            { itemId: "item-ok", name: "Power Cell", compatible: true },
            {
              itemId: "item-bad",
              name: "Huge Drive",
              compatible: false,
              refusal: "Too large for a small interior mount.",
            },
          ],
        },
      },
    ],
  };

  const hullWin = createShipSystemsWindow(
    () => state,
    {
      close: vi.fn(),
      inspect: vi.fn(),
      power: vi.fn(),
      repairVoxel,
    },
    { initialGroup: "Hull" },
  );
  ui.hits = [];
  textSpy.mockClear();
  hullWin.draw(ui);
  const hullWords = textSpy.mock.calls.map(([s]) => s);
  expect(hullWords.filter((w) => w.includes("45"))).toEqual(["45 %"]);
  expect(
    hullWords.some(
      (w) => w.includes("ship-1") || w.includes("hull:") || w.includes("Cell "),
    ),
  ).toBe(false);
  const fullBtn = ui.hits.find(
    (h) => h.id === "hull-repair-full-ship-1:0:12:4:16",
  );
  expect(fullBtn?.disabled).toBeFalsy();
  fullBtn?.action?.();
  expect(repairVoxel).toHaveBeenCalledWith("ship-1:0:12:4:16", 0.55);

  const mountWin = createShipSystemsWindow(
    () => state,
    {
      close: vi.fn(),
      inspect: vi.fn(),
      power: vi.fn(),
      socketPart,
      unsocketPart,
    },
    { initialGroup: "Mounts" },
  );
  ui.hits = [];
  textSpy.mockClear();
  mountWin.draw(ui);
  const mountWords = textSpy.mock.calls.map(([s]) => s);
  expect(
    mountWords.some(
      (w) =>
        w.includes("mount:") ||
        w.includes("aux-bat-1") ||
        w.includes("interior.sm"),
    ),
  ).toBe(false);
  expect(
    ui.hits.find((h) => h.id === "mount-socket-aux-bat-1-item-bad")?.disabled,
  ).toBe(true);
  ui.hits.find((h) => h.id === "mount-socket-aux-bat-1-item-ok")?.action?.();
  expect(socketPart).toHaveBeenCalledWith("aux-bat-1", "item-ok");
});

test("Ship systems Hull tab shows severed conduit cost, refusal, and splice action without raw IDs (#422)", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
  const textSpy = vi.spyOn(ui, "text");
  const repairRoute = vi.fn();

  const state: ShipSystemsState = {
    ready: true,
    name: "Wren",
    status: "Too little power",
    error: "",
    pending: "",
    budget: [],
    issues: [],
    engines: [],
    canInspect: false,
    directoryKey: "k-route",
    directory: [
      {
        id: "route:pwr-core",
        group: "Hull",
        name: "Severed power conduit",
        status: "Severed",
        details: [],
        links: [],
        ports: [],
        routeRepair: {
          routeId: "pwr-core",
          networkLabel: "Power conduit",
          materialNote: "1 PATCH KIT · YOU HAVE 2",
        },
      },
    ],
  };

  const win = createShipSystemsWindow(
    () => state,
    { close: vi.fn(), inspect: vi.fn(), power: vi.fn(), repairRoute },
    { initialGroup: "Hull" },
  );
  ui.hits = [];
  textSpy.mockClear();
  win.draw(ui);
  const words = textSpy.mock.calls.map(([s]) => s);
  expect(words.some((w) => w.includes("Power conduit"))).toBe(true);
  expect(words.some((w) => w.includes("1 PATCH KIT"))).toBe(true);
  expect(words.some((w) => w.includes("pwr-core"))).toBe(false);
  const btn = ui.hits.find((h) => h.id === "route-repair-pwr-core");
  expect(btn?.disabled).toBeFalsy();
  btn?.action?.();
  expect(repairRoute).toHaveBeenCalledWith("pwr-core");

  // Missing patch kits shows plain-word refusal and disables splice button.
  state.directory = [
    {
      ...state.directory![0]!,
      routeRepair: {
        routeId: "pwr-core",
        networkLabel: "Power conduit",
        materialNote: "1 PATCH KIT · YOU HAVE 0",
        refusal: "No patch kit in your bag or aboard",
      },
    },
  ];
  ui.hits = [];
  textSpy.mockClear();
  win.draw(ui);
  expect(
    textSpy.mock.calls.some(([s]) =>
      s.includes("No patch kit in your bag or aboard"),
    ),
  ).toBe(true);
  expect(ui.hits.find((h) => h.id === "route-repair-pwr-core")?.disabled).toBe(
    true,
  );
});

test("the Mounts tab opens a drone bay that stands on the roof, and pauses its drones (#1241)", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
  const openRepairBay = vi.fn(),
    switchRepairBay = vi.fn();
  let inReach = false;
  const view = createShipSystemsWindow(
    (): ShipSystemsState => ({
      ...{ ready: true, name: "Rinsey", status: "", error: "", pending: "" },
      ...{ budget: [], issues: [], engines: [], canInspect: false },
      directoryKey: "k",
      directory: [
        {
          ...{ id: "mount:drones", group: "Mounts", name: "Drone bay MD" },
          ...{ status: "Works", details: [], links: [], ports: [] },
          repairBay: { deviceId: "bay", enabled: true, patches: 2, inReach },
        },
      ],
    }),
    {
      ...{ close: vi.fn(), inspect: vi.fn(), power: vi.fn() },
      ...{ openRepairBay, switchRepairBay },
    },
    { initialGroup: "Mounts" },
  );
  const hit = (id: string) => {
    ui.hits = [];
    view.draw(ui);
    return ui.hits.find((h) => h.id === id);
  };
  expect(hit("repair-bay-open-bay")?.disabled).toBe(true);
  hit("repair-bay-switch-bay")?.action?.();
  expect(switchRepairBay).toHaveBeenCalledWith("bay", false);
  inReach = true;
  expect(hit("repair-bay-open-bay")?.disabled).toBeFalsy();
  hit("repair-bay-open-bay")?.action?.();
  expect(openRepairBay).toHaveBeenCalledWith("bay");
});
