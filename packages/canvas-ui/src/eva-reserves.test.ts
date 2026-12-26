import { expect, it } from "vitest";
import { breathCount, evaMeters, nearbyEvaGear } from "./eva-reserves";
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
  expect(nearbyEvaGear()).toBeUndefined();
  expect(
    nearbyEvaGear({ ...reachable, items: [], containers: [] }),
  ).toBeUndefined();
  expect(nearbyEvaGear(reachable)).toBe("locker");
  expect(nearbyEvaGear({ ...reachable, containers: [] })).toBeUndefined();
  expect(nearbyEvaGear({ ...reachable, items: [] })).toBeUndefined();
  for (const change of [
    { scopedCargo: false, carried: true },
    { placementId: "ground:2" },
    { id: "other" },
  ])
    expect(
      nearbyEvaGear({
        ...reachable,
        containers: [{ ...locker, ...change }],
      }),
    ).toBeUndefined();
});

it("points to needed protection only, leaving optional mag boots and duplicates alone", () => {
  const worn: InventoryItem = {
    ...helmet,
    id: "worn",
    equipmentSlot: "helmet",
    containerId: "",
  };
  expect(
    nearbyEvaGear({ ...reachable, items: [worn, helmet] }),
  ).toBeUndefined();
  expect(
    nearbyEvaGear({
      ...reachable,
      items: [{ ...helmet, definitionId: "field-pack" }],
    }),
  ).toBeUndefined();
  const body = { ...helmet, id: "suit", definitionId: "wardrobe-suit-body" };
  // The whole suit covers the feet. Without it, the boots seal them.
  const boots = { ...helmet, definitionId: "wardrobe-suit-boots" };
  const wornBody: InventoryItem = {
    ...body,
    equipmentSlot: "uniform",
    containerId: "",
  };
  expect(
    nearbyEvaGear({ ...reachable, items: [boots, wornBody] }),
  ).toBeUndefined();
  expect(nearbyEvaGear({ ...reachable, items: [boots] })).toBe("locker");
  expect(nearbyEvaGear({ ...reachable, items: [worn, helmet, body] })).toBe(
    "locker",
  );
  expect(
    nearbyEvaGear({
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
  ).toBeUndefined();
});

it("includes missing modular coverage and stops offering an already protected region", () => {
  const gloves = { ...helmet, definitionId: "wardrobe-study-eva-pilot-gloves" };
  expect(nearbyEvaGear({ ...reachable, items: [gloves] })).toBe("locker");
  expect(
    nearbyEvaGear({
      ...reachable,
      items: [
        gloves,
        { ...gloves, id: "worn", containerId: "", equipmentSlot: "gloves" },
      ],
    }),
  ).toBeUndefined();
});

it("full health in items that add part of a point never reads above the limit", () => {
  const [health] = evaMeters(undefined, { health: 108.4, maxHealth: 108.4 });
  expect(health).toMatchObject({ current: 108, max: 108 });
});

it("counts a held breath down from what the character has, and asks to be drawn for each second", () => {
  const due = 100_000_000n,
    count = (breathS: number) => {
      const out: number[] = [];
      let now = 100_000 - breathS * 1000;
      for (let c = breathCount({ due, breathS }, now); c;) {
        out.push(c.seconds);
        now += c.nextMs;
        c = breathCount({ due, breathS }, now);
      }
      return out;
    };
  expect(count(5)).toEqual([5, 4, 3, 2, 1]);
  // Deep Breath: it stood at 5 for half of the time.
  expect(count(10)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  // The clock of the browser is behind the server's.
  expect(breathCount({ due, breathS: 5 }, 92_000)?.seconds).toBe(5);
});
