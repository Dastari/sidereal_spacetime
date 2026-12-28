import { expect, test, vi } from "vitest";
import { createInventoryUI, type InventoryState } from "./inventory";
import { kitFixture } from "./kit/test-fixture";
import {
  canisterRefuelRefusal,
  fuelRowHeight,
  shipFuelRefusal,
  type ShipFuelState,
} from "./ship-refuel";
import { createShipSystemsWindow, type ShipSystemsState } from "./ship-systems";

function baseFuel(overrides: Partial<ShipFuelState> = {}): ShipFuelState {
  return {
    shipId: "ship-1",
    remainingL: 42,
    capacityL: 100,
    hasTank: true,
    tankDestroyed: false,
    canRefuel: true,
    canister: {
      containerId: "can-fuel-1",
      amountLitres: 20,
      capacityLitres: 20,
    },
    canisterFuelL: 20,
    canisterCount: 1,
    ...overrides,
  };
}

function makeSystemsState(fuel: ShipFuelState): ShipSystemsState {
  return {
    ready: true,
    name: "Wren Freighter",
    status: "Within budget",
    error: "",
    pending: "",
    budget: [{ label: "Generation", value: "180 kW" }],
    issues: [],
    engines: [],
    fuel,
    canInspect: false,
    directoryKey: "ship-1",
  };
}

test("Ship systems Fuel section renders at desktop and phone sizes and pours clamped litres", () => {
  for (const [w, h, expectedRowH] of [
    [1280, 720, 56],
    [390, 844, 94],
  ] as const) {
    const { ui } = kitFixture(w, h);
    ui.width = w;
    ui.height = h;
    const refuel = vi.fn();
    const state = makeSystemsState(
      baseFuel({
        remainingL: 90,
        capacityL: 100,
        canister: {
          containerId: "can-fuel-1",
          amountLitres: 20,
          capacityLitres: 20,
        },
      }),
    );
    const win = createShipSystemsWindow(() => state, {
      close: vi.fn(),
      inspect: vi.fn(),
      power: vi.fn(),
      refuel,
    });
    ui.hits = [];
    win.draw(ui);
    const btn = ui.hits.find((hit) => hit.id === "ship-refuel:ship-1");
    expect(btn).toBeDefined();
    expect(btn?.disabled).toBeFalsy();
    expect(fuelRowHeight(w < 550 ? w - 40 : 740)).toBe(expectedRowH);
    btn?.action?.();
    expect(refuel).toHaveBeenCalledExactlyOnceWith("can-fuel-1", 10);
  }
});

test("Ship systems Fuel section disables button with plain-words refusal for every blocked case", () => {
  const cases: readonly [string, Partial<ShipFuelState>, string][] = [
    ["not your ship", { canRefuel: false }, "Not your ship"],
    [
      "no fuel tank",
      { hasTank: false, remainingL: 0, capacityL: 0 },
      "No fuel tank aboard",
    ],
    ["destroyed tank", { tankDestroyed: true }, "Fuel tank is destroyed"],
    ["tank full", { remainingL: 100, capacityL: 100 }, "Fuel tank is full"],
    [
      "canister empty",
      { canister: undefined, canisterFuelL: 0, canisterCount: 1 },
      "Fuel canister is empty",
    ],
    [
      "no canister in reach",
      { canister: undefined, canisterFuelL: 0, canisterCount: 0 },
      "No fuel canister in reach",
    ],
  ];

  for (const [, overrides, expectedReason] of cases) {
    const fuel = baseFuel(overrides);
    expect(shipFuelRefusal(fuel)).toBe(expectedReason);
    const { ui } = kitFixture(1280, 720);
    ui.width = 1280;
    ui.height = 720;
    const refuel = vi.fn();
    const win = createShipSystemsWindow(() => makeSystemsState(fuel), {
      close: vi.fn(),
      inspect: vi.fn(),
      power: vi.fn(),
      refuel,
    });
    ui.hits = [];
    win.draw(ui);
    const btn = ui.hits.find((hit) => hit.id === "ship-refuel:ship-1");
    expect(btn?.disabled).toBe(true);
    expect(btn?.a11y?.description).toBe(expectedReason);
    btn?.action?.();
    expect(refuel).not.toHaveBeenCalled();
  }
});

test("Fuel canister item menu offers Refuel ship when aboard, pours fuel, and explains refusals", () => {
  const makeState = (
    fuel: ShipFuelState | undefined,
    canisterLitres: number,
    liquidType = "fuel",
  ): InventoryState => ({
    revision: "1",
    shipFuel: fuel,
    carriedMassKg: 4,
    carryLimitKg: 40,
    hotbar: [],
    items: [
      {
        id: "item-can",
        definitionId: "resource-canister",
        containerId: "pack",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
      },
    ],
    containers: [
      {
        id: "pack",
        parentItemId: "",
        kind: "grid",
        name: "Pack",
        width: 4,
        height: 4,
        maxMassKg: 40,
        capacityLitres: 0,
        amountLitres: 0,
        liquidType: "",
        carried: true,
      },
      {
        id: "can-liq",
        parentItemId: "item-can",
        kind: "liquid",
        name: "Fuel canister",
        width: 0,
        height: 0,
        maxMassKg: 0,
        capacityLitres: 20,
        amountLitres: canisterLitres,
        liquidType,
        carried: true,
      },
    ],
  });

  const openCanisterMenu = (state: InventoryState, refuelShip = vi.fn()) => {
    const { ui } = kitFixture(1280, 720);
    ui.width = 1280;
    ui.height = 720;
    const actions = {
      claimKit: vi.fn(),
      moveItem: vi.fn(),
      equipItem: vi.fn(),
      assignHotbar: vi.fn(),
      activateHotbar: vi.fn(),
      refuelShip,
    };
    const board = createInventoryUI(ui, actions);
    board.open("inventory");
    const draw = () => {
      ui.hits = [];
      board.draw(state, { x: 0, y: 0, w: 1280, h: 720 }, "Review", () => {});
    };
    draw();
    const slot = ui.hits.find((h) => h.id === "item-inventory-item-can");
    expect(slot?.context).toBeDefined();
    slot!.context!({
      x: slot!.rect.x + 4,
      y: slot!.rect.y + 4,
      button: 2,
      shiftKey: false,
    });
    draw();
    return {
      entry: ui.hits.find((h) => h.id === "refuel-ship"),
      refuelShip,
    };
  };

  // Ready to pour: clamps to remaining room.
  const ok = openCanisterMenu(
    makeState(baseFuel({ remainingL: 88, capacityL: 100 }), 20),
  );
  expect(ok.entry).toBeDefined();
  expect(ok.entry?.label).toBe("Refuel ship");
  expect(ok.entry?.disabled).toBeFalsy();
  ok.entry?.action?.();
  expect(ok.refuelShip).toHaveBeenCalledExactlyOnceWith("can-liq", 12);

  // Not aboard a ship: action omitted.
  const away = openCanisterMenu(makeState(undefined, 20));
  expect(away.entry).toBeUndefined();

  // Water canister: action omitted.
  const water = openCanisterMenu(makeState(baseFuel(), 20, "water"));
  expect(water.entry).toBeUndefined();

  // Refused cases: disabled with plain-words explanation.
  const refused: readonly [ShipFuelState, number, string][] = [
    [baseFuel({ canRefuel: false }), 20, "Not your ship"],
    [
      baseFuel({ hasTank: false, remainingL: 0, capacityL: 0 }),
      20,
      "No fuel tank aboard",
    ],
    [baseFuel({ tankDestroyed: true }), 20, "Fuel tank is destroyed"],
    [baseFuel({ remainingL: 100, capacityL: 100 }), 20, "Fuel tank is full"],
    [baseFuel(), 0, "Fuel canister is empty"],
  ];
  for (const [fuel, litres, expected] of refused) {
    expect(canisterRefuelRefusal(fuel, litres)).toBe(expected);
    const { entry, refuelShip } = openCanisterMenu(makeState(fuel, litres));
    expect(entry?.disabled).toBe(true);
    expect(entry?.a11y?.description).toBe(expected);
    entry?.action?.();
    expect(refuelShip).not.toHaveBeenCalled();
  }
});

test("Ship systems shows the price before fuel is bought, and what an empty purse gets", () => {
  for (const [w, h] of [
    [1280, 720],
    [390, 844],
  ]) {
    const draw = (
      credits: number | undefined,
      remainingL = 140,
      crew = false,
    ) => {
      const { ui } = kitFixture(w, h);
      const text: string[] = [];
      ui.ctx.fillText = (part) => void text.push(part);
      ui.width = w!;
      ui.height = h!;
      const buyFuel = vi.fn();
      const state = makeSystemsState(
        baseFuel({
          ...{ capacityL: 1400, remainingL, crew },
          sale:
            credits === undefined
              ? undefined
              : { stationId: "s", stationName: "Keystone", credits },
        }),
      );
      const win = createShipSystemsWindow(() => state, {
        ...{ close: vi.fn(), inspect: vi.fn(), power: vi.fn(), buyFuel },
      });
      ui.hits = [];
      win.draw(ui);
      return {
        buyFuel,
        words: text.join(" ").replace(/\s+/g, " "),
        buttons: ui.hits.filter(({ id }) => id.startsWith("buy-fuel:")),
      };
    };
    const rich = draw(500);
    expect(rich.buttons.map(({ label }) => label)).toEqual([
      "A quarter of the tank: 350 L for 88 credits",
      "Fill the tank: 1,260 L for 315 credits",
    ]);
    rich.buttons[1]!.action!();
    expect(rich.buyFuel).toHaveBeenCalledExactlyOnceWith(1260, 315);
    expect(draw(0).buttons).toEqual([]);
    // A friend pours from a canister; the owner buys.
    expect(draw(500, 140, true).buttons).toEqual([]);
    expect(draw(0).words).toContain("The first 10% of a tank is free");
    expect(draw(undefined, 0).words).toContain("a tow home is free");
  }
});
