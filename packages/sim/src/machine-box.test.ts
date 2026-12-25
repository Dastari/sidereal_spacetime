import { expect, test } from "vitest";
import { FACTORY_PROFILES } from "@sidereal/content/factory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { createFloor } from "./factory-floor";
import { emptyBin } from "./factory-floor-demo";
import { LINE_DESIGNS } from "./factory-line-designs";
import {
  isMachineBox,
  machineBox,
  machineBoxId,
  readMachineBoxId,
} from "./machine-box";
import { placeRefusal, policyTakes } from "./inventory-slot-policy";

const goodsOf = (id: string) =>
  id === "cooling-water"
    ? undefined
    : {
        name: id,
        tag: id.endsWith("ore") ? "material.ore" : "material.metal",
        width: 1,
        height: 1,
        massKg: 1,
        maxStack: 10,
      };
/** The first machine of a line, with these goods in it. */
function machine(size: "sm" | "md", input: object, output: object) {
  const { layout, orders, crates } = structuredClone(
    LINE_DESIGNS.find(({ id }) => id === "keystone-iron")!,
  );
  const floor = createFloor(
    manufacturingCatalog(),
    layout,
    orders,
    Object.fromEntries(crates.map(({ store }) => [store, emptyBin(100)])),
  );
  Object.assign(floor.state.plants.smelter!, { size, input, output });
  return machineBox(floor, "smelter", goodsOf)!;
}

test("a small machine shows its stacks, a free place for more, and gives what it made", () => {
  const box = machine("sm", { "iron-ore": 24 }, { "iron-ingot": 8 });
  expect(
    box.holds.map(({ side, id, quantity }) => [side, id, quantity]),
  ).toEqual([
    ["in", "iron-ore", 10],
    ["in", "iron-ore", 10],
    ["in", "iron-ore", 4],
    ["out", "iron-ingot", 8],
  ]);
  const free = box.policy.slots.filter(
    (s) => !box.holds.some(({ x, y }) => x === s.x && y === s.y),
  );
  expect(free).toMatchObject([{ allowedTags: ["material.ore"] }]);
  expect(placeRefusal(box.policy, free[0]!.x, free[0]!.y)).toBeUndefined();
  const { x, y } = box.holds.at(-1)!;
  expect(placeRefusal(box.policy, x, y)).toMatch(/only come out/);
  expect(policyTakes(box.policy)).toBe("Takes iron-ore");
  // Full: no place invites more.
  const { bufferUnits } = FACTORY_PROFILES.smelter;
  const full = machine("sm", { "iron-ore": bufferUnits }, {});
  expect(full.policy.slots).toHaveLength(Math.ceil(bufferUnits / 10) + 1);
});

test("a larger machine shows everything and takes nothing by hand", () => {
  const box = machine(
    "md",
    { "iron-ore": 5, "cooling-water": 9 },
    { "iron-ingot": 900 },
  );
  expect(box.policy.slots.every(({ takeOnly }) => takeOnly)).toBe(true);
  // A gas or liquid is nothing to hold, and the window has an end.
  expect(new Set(box.holds.map(({ id }) => id))).toEqual(
    new Set(["iron-ore", "iron-ingot"]),
  );
  expect(box.holds).toHaveLength(9);
});

test("the box of a machine has a name of its own", () => {
  const id = machineBoxId("ship-1/built:cargo-s", "p1");
  expect(readMachineBoxId(id)).toEqual({
    lineId: "ship-1/built:cargo-s",
    machineId: "p1",
  });
  expect(isMachineBox("ship-1/bastion-iron/goods")).toBe(false);
});
