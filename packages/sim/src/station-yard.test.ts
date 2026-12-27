import { expect, it } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { STATION_CORE_PLAN } from "@sidereal/content/prefabs";
import {
  withEconomyFactors,
  economySettings,
} from "@sidereal/content/economy-factors";
import { materialWorth } from "@sidereal/content/item-sources";
import { editVessel, PLAYER_PROFILE } from "./vessel-edit";
import { shipOrder } from "./ship-order";
import { materialCredits } from "@sidereal/content/ship-materials";
import { SHOP_PRICES } from "@sidereal/content/shop-economy";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { YARD, YARD_SHIPS } from "@sidereal/content/yard-ships";
import { tradedShelves } from "./station-economy";
import { bulkWorth, resaleWorth, SHOP_ITEM_SOURCE } from "./station-shops";
import {
  kilograms,
  usedShip,
  yardIntake,
  yardRound,
  yardShip,
  yardWorksOn,
  type YardState,
} from "./station-yard";

const fresh = (): YardState[] =>
  YARD_SHIPS.map((prefabId, n) => ({
    ...{ prefabId, stock: 0, done: {}, waitsFor: [] },
    sinceMicros: BigInt(n),
  }));

it("builds a ship out of exactly its material, from shelves that are more than half full", () => {
  const shelves = tradedShelves("keystone").map((s) => ({
    ...s,
    quantity: s.offer.full,
  }));
  let yard = fresh();
  const first = yardWorksOn(yard)!.prefabId,
    { bill, massKg } = yardShip(first)!;
  const taken: Record<string, number> = {};
  let hours = 0;
  for (; !yard[0]!.stock && hours < 500; hours++) {
    // The metal ship and the players fill the shelves up again.
    if (hours % 24 === 0) for (const s of shelves) s.quantity = s.offer.full;
    const round = yardRound(yard, shelves, 9n)!;
    let kg = 0;
    for (const { shelf, units } of round.taken) {
      const { definitionId: id, full } = shelf.offer;
      shelf.quantity -= units;
      expect(shelf.quantity, id).toBeGreaterThanOrEqual(full * YARD.leaves);
      taken[id] = (taken[id] ?? 0) + units;
      kg += units;
    }
    expect(kg).toBeLessThanOrEqual(YARD.kgAnHour);
    yard = yard.map((y) => (y.prefabId === first ? round.state : y));
  }
  expect(taken).toEqual(bill);
  expect(kilograms(bill)).toBe(massKg);
  expect(hours).toBeGreaterThan(24);
  // With one ready it goes on to the next.
  expect(yard[0]).toMatchObject({ stock: 1, done: {} });
  expect(yardWorksOn(yard)!.prefabId).toBe(YARD_SHIPS[1]);
});
it("stops when the shelves are low, and says what it waits for", () => {
  const empty = tradedShelves("keystone").map((s) => ({ ...s, quantity: 0 }));
  const round = yardRound(fresh(), empty, 9n)!;
  expect(round.taken).toEqual([]);
  expect(round.state.waitsFor).toContain("iron-ingot");
  expect(round.state.stock).toBe(0);
});
it("asks what the pieces cost, so that taking a bought ship apart always loses", () => {
  for (const id of YARD_SHIPS) {
    const { prefab, bill, price } = yardShip(id)!;
    const parts = prefab.mounts.reduce((sum, { component }) => {
      const d = inventoryDefinition(shipPartItemId(component));
      return sum + Number(resaleWorth(d, SHOP_ITEM_SOURCE) ?? 0n);
    }, 0);
    const material = Object.entries(bill).reduce(
      (sum, [good, n]) => sum + n * bulkWorth(inventoryDefinition(good))!,
      0,
    );
    // Even if a part came back both whole and as material.
    expect(
      (parts + material) * SHOP_PRICES.pay.empty,
      prefab.name,
    ).toBeLessThan(price * 0.75);
    expect(parts, prefab.name).toBeLessThan(price);
  }
});

it("buys a ship back for three quarters of its material, less for damage, and loses no kilogram of it", () => {
  const catalog = defaultPrefabComponentCatalog();
  const massOf = (id: string) => inventoryDefinition(id)?.massKg ?? 1;
  for (const id of YARD_SHIPS) {
    const { prefab, bill, massKg, price, crate } = yardShip(id)!,
      crates = crate ? [crate] : [];
    const whole = usedShip(
      prefab,
      catalog,
      { voxels: [], components: [] },
      crates,
    );
    expect(whole.credits, id).toBe(Math.floor(0.75 * materialCredits(bill)));
    expect(whole.credits, id).toBeLessThan(0.75 * price);

    const reactor = prefab.mounts.find((m) =>
      m.component.startsWith("reactor"),
    )!;
    const hurt = usedShip(
      prefab,
      catalog,
      {
        voxels: [],
        components: [
          {
            ...{ id: "d", objectId: `mount:${reactor.id}` },
            ...{ componentId: reactor.component, state: "damaged" },
            ...{ hp: 50, maxHp: 100 },
          },
        ],
      },
      crates,
    );
    expect(hurt.credits, id).toBeLessThan(whole.credits);

    for (const quantity of [0, 10_000]) {
      const shelves = tradedShelves("keystone").map((s) => ({
        ...s,
        quantity,
      }));
      const kg = (ship: typeof whole) =>
        yardIntake(ship, shelves).reduce(
          (sum, { definitionId, units, shelf }) => {
            // A full shelf takes no more parts, so they come as metal.
            if (quantity) expect(definitionId).not.toMatch(/^part\./);
            expect(shelf, definitionId).toBeDefined();
            return sum + units * massOf(definitionId);
          },
          0,
        );
      // Parts weigh a whole number of kilograms in the bill.
      expect(Math.abs(kg(whole) - massKg), id).toBeLessThan(12);
      expect(kg(hurt), id).toBeLessThan(kg(whole) - 100);
      const reactors = (ship: typeof whole) =>
        yardIntake(ship, shelves).some(
          (l) => l.definitionId === shipPartItemId(reactor.component),
        );
      expect([reactors(whole), reactors(hurt)]).toEqual([!quantity, false]);
    }
  }
});

it("counts the crate a ship came with once, so that free crates put into it never earn anything", () => {
  const catalog = defaultPrefabComponentCatalog(),
    pays = (id: string, ...crates: Parameters<typeof usedShip>[3] & {}) =>
      usedShip(
        yardShip(id)!.prefab,
        catalog,
        { voxels: [], components: [] },
        crates,
      ).credits;
  const crated = YARD_SHIPS.filter((id) => yardShip(id)!.crate);
  expect(crated).toContain("fed.s.shuttle-plan");
  for (const id of YARD_SHIPS) {
    const { crate, price } = yardShip(id)!,
      bare = pays(id),
      full = crate ? pays(id, crate) : bare;
    if (crate) expect(full, id).toBeGreaterThan(bare);
    expect(full, id).toBeLessThan(price);
    expect(pays(id, "cargo-crate-large", "cargo-crate-large"), id).toBe(full);
    expect(pays(id, "cargo-crate-quarter"), id).toBeLessThanOrEqual(full);
  }
});

it("selling a fabricated core and its extensions cannot buy back the inputs", () => {
  const catalog = defaultPrefabComponentCatalog(),
    cost = materialWorth({ id: "station-core" })!;
  const sell = (doc: typeof STATION_CORE_PLAN) =>
    usedShip(doc, catalog, { components: [], voxels: [] }, [
      "cargo-crate-large",
    ]).credits;
  const core = sell(STATION_CORE_PLAN);
  expect(core).toBe(Math.floor(cost * 0.75));
  const share = economySettings.get("setting:resale:crafted")!;
  expect(
    withEconomyFactors({ [share.id]: { price: share.factor(0.5) } }, () =>
      sell(STATION_CORE_PLAN),
    ),
  ).toBe(Math.floor(cost / 2));
  const added = editVessel(
    STATION_CORE_PLAN,
    [{ do: "hull-add", cell: [14, 0] }],
    { catalog, profile: PLAYER_PROFILE },
  );
  if (!added.ok) throw Error(added.problems[0].text);
  const price = materialCredits(
    shipOrder(STATION_CORE_PLAN, added.document, catalog).needs,
  );
  const total = sell(added.document);
  expect(total).toBeGreaterThan(core);
  expect(total).toBeLessThanOrEqual(Math.floor((cost + price) * 0.75));
  expect(total - core).toBeLessThan(price);
});
