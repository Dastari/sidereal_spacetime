import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { BASTION_PLAN, WREN_PLAN } from "@sidereal/content/prefabs";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import { expect, it } from "vitest";
import { readObjectTip, type TipObject } from "./object-tip";
import { prefabObjectDetails } from "./prefab-objects";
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

it("a gun of the own ship: switched from the helm by a click, and E still leaves the helm", () => {
  const catalog = defaultPrefabComponentCatalog(),
    ship = { doc: BASTION_PLAN, catalog, furnishings: {} },
    gun = BASTION_PLAN.mounts.find((m) => m.id === "flak")!,
    id = `prefab:mount:${gun.id}`,
    at = { x: 0, y: 0 };
  const shelf: TipObject = {
    ...{ id: "shelf", name: "Shelf", box: [0, 0, 0, 1, 1, 1] },
    offers: [
      {
        ...{ id: "open", verb: "crate", label: "Open" },
        ...{ distanceM: 0, reachM: 2 },
        run: { kind: "container", id: "shelf" },
      },
    ],
  };
  const read = (sits?: "helm", selected = id) => {
    const tips = shipTips({
      ...{ at, ship, sits, interactions: [], containers: [], cargo: [] },
      ...{ ground: [], machines: [shelf] },
      details: (of) =>
        prefabObjectDetails(
          ...([of, BASTION_PLAN, catalog, "owner"] as const),
          {
            shipId: "ship",
            switches: [
              {
                ...{ shipId: "ship", mountId: gun.id, deviceId: "d" },
                ...{
                  reachable: false,
                  atConsole: !!sits,
                  enabled: true,
                  revision: 0n,
                },
              },
            ],
          },
          { localX: 0, localY: 0 },
        ),
    });
    return readObjectTip({
      ...tips,
      ...{ at, facing: 0, selected },
      actor: { pose: sits ?? "standing" },
    });
  };
  const helm = read("helm")!;
  expect(helm.rows).toMatchObject([{ label: "Switch off", allowed: true }]);
  expect(helm.rows[0]!.key).toBeUndefined();
  expect(helm.leave).toMatchObject({ label: "Leave the helm", key: "E" });
  expect(helm.commands.get("leave-helm")).toEqual({ kind: "helm" });
  // What needs hands says nothing there: the helm itself is shown, with the same key.
  expect(read("helm", shelf.id)!.rows).toMatchObject([{ id: "leave-helm" }]);
  expect(read(undefined, shelf.id)!.rows).toMatchObject([{ id: "open" }]);
  expect(read()!.rows).toMatchObject([
    { label: "Switch off", allowed: false, why: "Only at a console" },
  ]);
});
