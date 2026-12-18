import { expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { helmMountIds } from "./helm-mounts";

it("groups only the three Wren roof weapons at the helm", () => {
  expect(helmMountIds(undefined)).toEqual([]);
  expect(
    helmMountIds({
      doc: PREFAB_SHIPS.find((d) => d.id === "fed.s.wren")!,
      catalog: defaultPrefabComponentCatalog(),
      furnishings: {},
    }).sort(),
  ).toEqual(["guns-a", "guns-b", "turret"]);
});
