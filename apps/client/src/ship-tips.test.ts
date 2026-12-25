import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { expect, it } from "vitest";
import { HELM_OBJECT, shipTips } from "./ship-tips";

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

it("offers the helm at the console before the switch of the console", () => {
  const at = { x: 0, y: 4 };
  const offers = (sits?: "helm") =>
    shipTips({
      at,
      ship: {
        doc: WREN_PLAN,
        catalog: defaultPrefabComponentCatalog(),
        furnishings: {},
      },
      interactions: [],
      helm: { ...at, taken: false },
      sits,
      containers: [],
      cargo: [],
      ground: [],
      machines: [],
      details: () =>
        ({
          name: "Navigation console SM",
          distance: 0,
          actions: [
            { id: "switch:helm:off", label: "Switch off", enabled: true },
          ],
        }) as unknown as ReturnType<Parameters<typeof shipTips>[0]["details"]>,
    })
      .object(HELM_OBJECT)!
      .offers.map(({ label }) => label);
  expect(offers()).toEqual(["Take the helm", "Switch off"]);
  expect(offers("helm")).toEqual(["Leave the helm", "Switch off"]);
});
