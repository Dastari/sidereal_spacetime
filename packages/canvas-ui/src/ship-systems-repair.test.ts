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
        name: "Hull at the bridge, port side",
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
