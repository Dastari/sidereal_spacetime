import { expect, test } from "vitest";
import {
  prefabMountArcs,
  readShipPrefab,
  validateShipPrefab,
} from "../ship-prefab";
import { defaultPrefabComponentCatalog } from "../ship-prefab-catalog";
import {
  FED_SENTINEL,
  PREFAB_SHIPS,
  STARTER_CANDIDATES,
  prefabById,
} from "./index";

test("the standalone Sentinel resolves by asset ID outside the player fleet", () => {
  const platform = prefabById("fed.s.sentinel")!;
  expect(platform).toBe(FED_SENTINEL);
  expect(PREFAB_SHIPS.some((doc) => doc.id === platform.id)).toBe(false);
  expect(STARTER_CANDIDATES).not.toContain(platform.id);
  const document = readShipPrefab(JSON.parse(JSON.stringify(platform)));
  const catalog = defaultPrefabComponentCatalog();
  expect(
    validateShipPrefab(document, catalog).filter(
      (issue) => issue.severity === "error",
    ),
  ).toEqual([]);
  const arcs = prefabMountArcs(document, catalog);
  const turrets = arcs.filter((arc) => arc.category === "weapon");
  expect(turrets).toHaveLength(4);
  expect(new Set(turrets.map((t) => t.boresightRad)).size).toBe(4);
  for (const gun of turrets)
    expect(gun).toMatchObject({
      component: "autocannon.sm",
      kind: "turret",
      arcDeg: 360,
    });
  expect(arcs.find((arc) => arc.category === "sensor")).toMatchObject({
    component: "scanner-mast.sm",
    arcDeg: 360,
    rangeM: 600,
  });
});
