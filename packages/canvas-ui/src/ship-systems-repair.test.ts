import { expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createShipSystemsWindow, type ShipSystemsState } from "./ship-systems";

test("Ship systems Hull tab repairs damaged spots in reach and Mounts tab fits/removes parts", () => {
  const { ui } = kitFixture(1280, 800);
  ui.width = 1280;
  ui.height = 800;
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
        id: "hull:spot-1",
        group: "Hull",
        name: "Hull Deck 1 (1.0, 0.5)",
        status: "40% integrity · 1.5 m",
        details: [],
        links: [],
        ports: [],
        hullRepair: {
          spotId: "spot-1",
          deckIndex: 0,
          integrity: 0.4,
          distanceM: 1.5,
          reachM: 4,
          inReach: true,
          materialNote: "1 PATCH KIT · YOU HAVE 3",
        },
      },
      {
        id: "mount:aux-1",
        group: "Mounts",
        name: "Aux Bay",
        status: "Empty frame",
        details: [],
        links: [],
        ports: [],
        mountFit: {
          mountId: "aux-1",
          deckId: "deck-1",
          frameKind: "interior.sm",
          frameInstalled: true,
          canEdit: true,
          bagParts: [
            { itemId: "item-ok", name: "Power Cell", compatible: true },
            {
              itemId: "item-bad",
              name: "Huge Drive",
              compatible: false,
              refusal: "Too large",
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
  hullWin.draw(ui);
  const fullBtn = ui.hits.find((h) => h.id === "hull-repair-full-spot-1");
  expect(fullBtn?.disabled).toBeFalsy();
  fullBtn?.action?.();
  expect(repairVoxel).toHaveBeenCalledWith("spot-1", 0.6);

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
  mountWin.draw(ui);
  expect(
    ui.hits.find((h) => h.id === "mount-socket-aux-1-item-bad")?.disabled,
  ).toBe(true);
  ui.hits.find((h) => h.id === "mount-socket-aux-1-item-ok")?.action?.();
  expect(socketPart).toHaveBeenCalledWith("aux-1", "item-ok");
});
