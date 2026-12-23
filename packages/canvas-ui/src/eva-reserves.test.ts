import { expect, it } from "vitest";
import { evaMeters, hasNearbyEvaGear } from "./eva-reserves";
import { palette } from "./toolkit";
import type { InventoryContainer, InventoryItem } from "./inventory";

it("keeps unknown telemetry empty and distinguishes zero from missing suit data", () => {
  expect(evaMeters().every((row) => row.current === undefined)).toBe(true);
  const [health, oxygen, battery, fuel] = evaMeters(
    {
      oxygenLitres: { current: 20, max: 100 },
      batteryKJ: { current: 95, max: 180 },
      propellantKg: { current: 0, max: 10 },
    },
    { health: 45.2, maxHealth: 100 },
  );
  expect(health).toMatchObject({ label: "Health", current: 46 });
  expect(oxygen).toMatchObject({
    label: "Oxygen !",
    unit: "L",
    color: palette.red,
  });
  expect(battery).toMatchObject({
    label: "Battery",
    unit: "kJ",
    color: palette.gold,
  });
  expect(fuel).toMatchObject({
    label: "Propellant !",
    unit: "kg",
    current: 0,
    color: palette.red,
  });
});

const locker: InventoryContainer = {
  id: "locker",
  scopedCargo: true,
  placementId: "suit-storage",
  name: "Suit locker",
  parentItemId: "",
  kind: "grid",
  width: 8,
  height: 8,
  maxMassKg: 90,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
};
const helmet: InventoryItem = {
  id: "helmet",
  containerId: locker.id,
  equipmentSlot: "",
  definitionId: "wardrobe-suit-helmet",
  x: 0,
  y: 0,
  rotated: false,
};
const reachable = {
  revision: "4",
  containers: [locker],
  items: [helmet],
  hotbar: [],
  carriedMassKg: 0,
  carryLimitKg: 32,
};

it("hides the locker shortcut as soon as reach or permission is lost, even at unchanged revision", () => {
  expect(hasNearbyEvaGear()).toBe(false);
  expect(hasNearbyEvaGear({ ...reachable, items: [], containers: [] })).toBe(
    false,
  );
  expect(hasNearbyEvaGear(reachable)).toBe(true);
  expect(hasNearbyEvaGear({ ...reachable, containers: [] })).toBe(false);
  expect(hasNearbyEvaGear({ ...reachable, items: [] })).toBe(false);
  for (const change of [
    { scopedCargo: false, carried: true },
    { placementId: "ground:2" },
    { id: "other" },
  ])
    expect(
      hasNearbyEvaGear({
        ...reachable,
        containers: [{ ...locker, ...change }],
      }),
    ).toBe(false);
});

it("points to needed protection only, leaving optional mag boots and duplicates alone", () => {
  const worn: InventoryItem = {
    ...helmet,
    id: "worn",
    equipmentSlot: "helmet",
    containerId: "",
  };
  expect(hasNearbyEvaGear({ ...reachable, items: [worn, helmet] })).toBe(false);
  expect(
    hasNearbyEvaGear({
      ...reachable,
      items: [{ ...helmet, definitionId: "field-pack" }],
    }),
  ).toBe(false);
  const body = { ...helmet, id: "suit", definitionId: "wardrobe-suit-body" };
  // The whole suit covers the feet. Without it, the boots seal them.
  const boots = { ...helmet, definitionId: "wardrobe-suit-boots" };
  const wornBody: InventoryItem = {
    ...body,
    equipmentSlot: "uniform",
    containerId: "",
  };
  expect(hasNearbyEvaGear({ ...reachable, items: [boots, wornBody] })).toBe(
    false,
  );
  expect(hasNearbyEvaGear({ ...reachable, items: [boots] })).toBe(true);
  expect(hasNearbyEvaGear({ ...reachable, items: [worn, helmet, body] })).toBe(
    true,
  );
  expect(
    hasNearbyEvaGear({
      ...reachable,
      items: [
        worn,
        helmet,
        { ...body, equipmentSlot: "uniform", containerId: "" },
        {
          ...worn,
          id: "pack",
          definitionId: "wardrobe-suit-pack",
          equipmentSlot: "back",
        },
      ],
    }),
  ).toBe(false);
});

it("includes missing modular coverage and stops offering an already protected region", () => {
  const gloves = { ...helmet, definitionId: "wardrobe-study-eva-pilot-gloves" };
  expect(hasNearbyEvaGear({ ...reachable, items: [gloves] })).toBe(true);
  expect(
    hasNearbyEvaGear({
      ...reachable,
      items: [
        gloves,
        { ...gloves, id: "worn", containerId: "", equipmentSlot: "gloves" },
      ],
    }),
  ).toBe(false);
});

it("full health in items that add part of a point never reads above the limit", () => {
  const [health] = evaMeters(undefined, { health: 108.4, maxHealth: 108.4 });
  expect(health).toMatchObject({ current: 108, max: 108 });
});
