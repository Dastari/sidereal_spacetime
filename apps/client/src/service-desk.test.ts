import { expect, test, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import {
  createBerthsSource,
  createServiceSource,
} from "@sidereal/canvas-ui/screens";
import { createServiceDesk } from "./service-desk";
vi.mock("./game-audio", () => ({
  gameAudio: { prepare: vi.fn(), play: vi.fn() },
}));

function desk() {
  const tables: Record<string, object[]> = {
      ownDockedShips: [],
      ownShips: [{ id: "a", name: "Tern" }],
      ownStationRepairOffer: [],
      ownStationRepairReport: [],
      ownShipBuildQueue: [],
      ownCharacterWallet: [{ credits: 1_000n }],
      ownCharacters: [{ id: "me", connected: true, shipId: "k" }],
    },
    db = Object.fromEntries(
      Object.keys(tables).map((name) => [
        name,
        {
          iter: () => tables[name]!,
          shipId: {
            find: (id: string) =>
              tables[name]!.find(
                (row) => (row as { shipId: string }).shipId === id,
              ),
          },
          id: {
            find: (id: string) =>
              tables[name]!.find((row) => (row as { id: string }).id === id),
          },
        },
      ]),
    ),
    buyShipFuel = vi.fn(async (_asked: object) => {}),
    buyShipRepair = vi.fn(async (_asked: object) => {}),
    connection = {
      ...{ isActive: true, db, reducers: { buyShipFuel, buyShipRepair } },
    } as unknown as DbConnection,
    page = createServiceSource(
      createBerthsSource(() => [{ id: "1A", name: "1A" }]),
      createServiceDesk(
        () => connection,
        () => {},
      ),
      () => {},
    ),
    row = () => page.sheet().table!.rows[0]!;
  return { tables, page, row, buyShipFuel, buyShipRepair };
}
const SHIP = {
  ...{ shipId: "a", stationId: "k", berthId: "1A" },
  ...{ remainingL: 100, capacityL: 1_000, pumpL: 5_000 },
};

test("own ships stand before the list of berths, which is as before for everybody else", () => {
  const { tables, page } = desk();
  expect(page.sheet()).toMatchObject({ id: "berths", title: "Berths" });
  expect(page.sheet().tabs).toBeUndefined();
  tables.ownDockedShips = [SHIP];
  expect(page.sheet().id).toBe("ships");
  // The room only ever reads the berths.
  expect(page.room().title).toBe("Berths");
  page.sheet().tabs![1]!.run();
  expect(page.sheet().tiles).toHaveLength(1);
});

test("fuel and repair are ordered for the price shown, and the answer of the server is read", async () => {
  const { tables, page, row, buyShipFuel, buyShipRepair } = desk();
  tables.ownDockedShips = [SHIP];
  expect(row().cells).toEqual(["TERN", "Low on fuel", "1A"]);
  const full = row().action!.menu!.find(({ id }) => id === "fuel-full")!;
  expect(full.cells).toEqual(["900 L", "225 cr"]);
  buyShipFuel.mockRejectedValueOnce(new Error("The price has changed"));
  full.run();
  await vi.waitFor(() =>
    expect(page.sheet()).toMatchObject({
      text: "The price has changed",
      figure: { value: "Refused" },
    }),
  );
  expect(buyShipFuel.mock.lastCall![0]).toMatchObject({
    ...{ shipId: "a", stationId: "k", litres: 900, mostCredits: 225 },
  });
  expect(page.back!()).toBe(true);

  const offer = {
    ...{
      shipId: "a",
      stationId: "k",
      excluded: [],
      goodsJson: "{}",
      shortJson: "[]",
    },
    ...{
      repairs: 9,
      possible: 9,
      possibleCredits: 1340,
      affordable: 4,
      credits: 340,
    },
  };
  tables.ownStationRepairOffer = [offer];
  expect(row().cells[1]).toBe("Partial repair");
  row().action!.menu![0]!.run();
  expect(buyShipRepair).not.toHaveBeenCalled();
  expect(page.sheet()).toMatchObject({
    figure: { value: "340 cr", label: "4 of 9 repairs" },
    text: "5 left out. Need 340 cr more.",
  });
  page.sheet().keys![0]!.run();
  await vi.waitFor(() =>
    expect(page.sheet().figure).toMatchObject({ value: "Order accepted" }),
  );
  expect(buyShipRepair.mock.lastCall![0]).toMatchObject({ mostCredits: 340 });
  // Drones at work, then nothing that the station has the parts for.
  tables.ownStationRepairOffer = [];
  tables.ownShipBuildQueue = [
    {
      shipId: "a",
      currentLabel: "Repair hull",
      status: "active",
      currentStep: 1,
      totalSteps: 4,
    },
  ];
  expect(page.sheet().text).toBe("Repair 2 of 4");
  tables.ownShipBuildQueue = [
    {
      ...tables.ownShipBuildQueue[0],
      status: "paused_undocked",
      statusReason: "Return to the berth",
    },
  ];
  expect(page.sheet().text).toContain("Return to the berth");
  page.sheet().keys![0]!.run();
  expect(row().cells[1]).toBe("Paused");
  tables.ownShipBuildQueue = [
    { ...tables.ownShipBuildQueue[0], status: "active" },
  ];
  expect(row().cells[1]).toBe("In repair");
  tables.ownShipBuildQueue = [];
  tables.ownStationRepairOffer = [{ ...offer, possible: 0, affordable: 0 }];
  expect(row().cells[1]).toBe("Parts missing");
  tables.ownStationRepairOffer = [
    { ...offer, possible: 0, affordable: 0, shortJson: '["nickel-ingot"]' },
  ];
  row().action!.menu![0]!.run();
  expect(page.sheet().text).toContain("Short of nickel ingot");
  expect(page.sheet().keys).toHaveLength(0);
  page.back!();
  tables.ownDockedShips = [{ ...SHIP, remainingL: 1_000 }];
  tables.ownStationRepairOffer = [];
  expect([row().cells[1], row().action]).toEqual(["Docked", undefined]);
});

test("33 of 35 shows the shortage before payment and reads fresh remaining work", async () => {
  const { tables, page, row, buyShipRepair } = desk();
  tables.ownDockedShips = [SHIP];
  tables.ownCharacterWallet = [{ credits: 20_000n }];
  const offer = {
    shipId: "a",
    stationId: "k",
    excluded: [
      { name: "Fusion reactor LG", count: 2, missing: ["copper-cathode"] },
    ],
    goodsJson: "{}",
    shortJson: '["copper-cathode"]',
    repairs: 35,
    possible: 33,
    possibleCredits: 10281,
    affordable: 33,
    credits: 10281,
  };
  tables.ownStationRepairOffer = [offer];
  expect(row().action!.menu![0]!.cells).toEqual([
    "33 of 35 repairs",
    "10,281 cr",
  ]);
  row().action!.menu![0]!.run();
  expect(page.room().title).toBe("Berths");
  expect(page.sheet()).toMatchObject({
    figure: { value: "10,281 cr", label: "33 of 35 repairs" },
    text: "2 left out. 2 × Fusion reactor LG need copper cathode.",
  });
  tables.ownStationRepairOffer = [];
  expect(page.sheet().keys).toHaveLength(0);
  tables.ownStationRepairOffer = [offer];
  page.sheet().keys![0]!.run();
  expect(buyShipRepair.mock.lastCall![0]).toMatchObject({ mostCredits: 10281 });
  tables.ownStationRepairOffer = [
    { ...offer, repairs: 2, possible: 0, affordable: 0, credits: 0 },
  ];
  await vi.waitFor(() => expect(page.sheet().text).toBe("2 still damaged."));
  tables.ownStationRepairReport = [
    {
      shipId: "a",
      requested: 35,
      ordered: 33,
      repaired: 33,
      outcome: "partial",
      charged: 10281,
      refunded: 0,
      endedMicros: 100n,
    },
  ];
  expect(page.sheet()).toMatchObject({
    figure: { value: "Partial", tone: "warning" },
    text: "33 of 35 repaired · 10,281 cr paid. 2 still damaged.",
  });
});

test("a full repair still takes one tap", () => {
  const { tables, row, buyShipRepair } = desk();
  tables.ownDockedShips = [SHIP];
  tables.ownStationRepairOffer = [
    {
      shipId: "a",
      stationId: "k",
      excluded: [],
      goodsJson: "{}",
      shortJson: "[]",
      repairs: 2,
      possible: 2,
      affordable: 2,
      credits: 20,
    },
  ];
  row().action!.menu![0]!.run();
  expect(buyShipRepair.mock.lastCall![0]).toMatchObject({ mostCredits: 20 });
});
