import { expect, it, vi } from "vitest";
import {
  REFILL_SUIT_PROPELLANT,
  refillSuitPropellant,
  suitPropellantSource,
} from "./suit-propellant";

function connection(
  options: { litres?: number; suitKg?: number; reachable?: boolean } = {},
) {
  const { litres = 80, suitKg = 4, reachable = true } = options;
  const rows = (...list: object[]) => ({ iter: () => list.values() });
  const refill = vi.fn(async () => undefined);
  return {
    refill,
    c: {
      db: {
        ownShipCargoContainers: rows(
          { id: "tank", sizeClass: "suit-propellant-tank", label: "Tank" },
          { id: "crate", sizeClass: "cargo-crate-small", label: "Crate" },
        ),
        ownReachableCargoContainers: reachable
          ? rows({
              id: "tank",
              kind: "liquid",
              amountLitres: litres,
              capacityLitres: 120,
              revision: 6n,
            })
          : rows(),
        ownEvaSuit: rows({ propellantKg: suitKg, revision: 3n }),
      },
      reducers: { refillSuitPropellant: refill },
    } as never,
  };
}
const card = (c: never) =>
  suitPropellantSource((c as { db: never }).db, "cargo:tank")!;

it("offers the refill only for a propellant tank", () => {
  const { c } = connection();
  const { db } = c as { db: never };
  expect(suitPropellantSource(db, "cargo:crate")).toBeUndefined();
  expect(suitPropellantSource(db, "prefab:tank")).toBeUndefined();
  expect(suitPropellantSource(db, undefined)).toBeUndefined();
  expect(card(c).action).toEqual({
    id: REFILL_SUIT_PROPELLANT,
    label: "Refill suit propellant",
    enabled: true,
  });
  expect(card(c).stats).toEqual([
    { label: "Stock", value: "80.0 / 120 L" },
    { label: "Suit", value: "4.0 / 10 kg" },
  ]);
});

it("explains an empty tank or full suit and disables out of reach", () => {
  expect(card(connection({ litres: 0 }).c).action).toMatchObject({
    label: "Propellant tank empty",
    enabled: false,
  });
  expect(card(connection({ suitKg: 10 }).c).action).toMatchObject({
    label: "Suit propellant full",
    enabled: false,
  });
  expect(card(connection({ reachable: false }).c).action.enabled).toBe(false);
});

it("sends seen revisions and no amount", () => {
  const { c, refill } = connection();
  void refillSuitPropellant(c, "cargo:tank", "op-1");
  expect(refill).toHaveBeenCalledWith({
    containerId: "tank",
    expectedContainerRevision: 6n,
    expectedSuitRevision: 3n,
    operationId: "op-1",
  });
  expect(() =>
    refillSuitPropellant(
      connection({ reachable: false }).c,
      "cargo:tank",
      "op-2",
    ),
  ).toThrow("Move closer");
});
