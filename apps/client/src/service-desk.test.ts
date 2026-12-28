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
      ownRepairOffer: [],
      ownShipBuildQueue: [],
      ownCharacterWallet: [{ credits: 1_000n }],
      ownCharacters: [{ id: "me", connected: true, shipId: "k" }],
    },
    db = Object.fromEntries(
      Object.keys(tables).map((name) => [
        name,
        {
          iter: () => tables[name]!,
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
  expect(row().cells).toEqual(["Tern", "Low on fuel", "1A"]);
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
    ...{ shipId: "a", stationId: "k", goodsJson: "{}", shortJson: "[]" },
    ...{ repairs: 9, possible: 9, affordable: 4, credits: 340 },
  };
  tables.ownRepairOffer = [offer];
  expect(row().cells[1]).toBe("Damaged");
  row().action!.menu![0]!.run();
  await vi.waitFor(() =>
    expect(page.sheet().figure).toMatchObject({ value: "Paid 340 cr" }),
  );
  expect(buyShipRepair.mock.lastCall![0]).toMatchObject({ mostCredits: 340 });
  page.sheet().keys![0]!.run();
  // Drones at work, then nothing that the station has the parts for.
  tables.ownRepairOffer = [];
  tables.ownShipBuildQueue = [{ shipId: "a" }];
  expect(row().cells[1]).toBe("In repair");
  tables.ownShipBuildQueue = [];
  tables.ownRepairOffer = [{ ...offer, possible: 0, affordable: 0 }];
  expect(row().cells[1]).toBe("Parts missing");
  tables.ownRepairOffer = [
    { ...offer, possible: 0, affordable: 0, shortJson: '["nickel-ingot"]' },
  ];
  expect(row().cells[1]).toBe("No nickel ingot");
  tables.ownDockedShips = [{ ...SHIP, remainingL: 1_000 }];
  tables.ownRepairOffer = [];
  expect([row().cells[1], row().action]).toEqual(["Ready", undefined]);
});
