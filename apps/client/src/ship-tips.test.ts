import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { expect, it } from "vitest";
import { shipTips } from "./ship-tips";

it("puts the tag of a crate where the crate stands, not where the plan counts from (#1241)", () => {
  const cargo = {
    id: "crate",
    sizeClass: "cargo-crate-medium",
    x: 5,
    y: -2,
    baseZm: 0,
    quarterTurns: 0,
  };
  const [x, y] = prefabToShipMetres(WREN_PLAN)([6, -1.5]);
  const tips = shipTips({
    at: { x, y: y - 2 },
    ship: {
      doc: WREN_PLAN,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    },
    interactions: [],
    containers: [{ id: "crate", name: "Medium crate", placedObjectId: "" }],
    cargo: [cargo],
    ground: [],
    machines: [],
    details: () => undefined,
  });
  const [minX, minY, , maxX, maxY] = tips.near[0]!.box;
  expect((minX + maxX) / 2).toBeCloseTo(x);
  expect((minY + maxY) / 2).toBeCloseTo(y);
  // It lies along the ship.
  expect(maxX - minX).toBeCloseTo(1);
  expect(maxY - minY).toBeCloseTo(2);
});
