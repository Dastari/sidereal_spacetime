import { expect, it } from "vitest";
import { PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { evaBodyBlocked, prefabHull, type EvaShipModel } from "./eva";
import { shipComponentCatalogFor } from "./prefab-ship-systems";
import {
  ammoSockets,
  outsideReachM,
  reachesFromOutside,
} from "./ship-ammo-places";

it("lets somebody beside the hull reach every weapon of every ship", () => {
  const catalog = defaultPrefabComponentCatalog(),
    parts = new Map(
      shipComponentCatalogFor(catalog.revision).components.map((part) => [
        part.id,
        part,
      ]),
    ),
    missed: string[] = [];
  let weapons = 0;
  for (const doc of PREFAB_SHIPS) {
    const hull = {
        hull: prefabHull(doc),
        entries: [],
      } as unknown as EvaShipModel,
      mounts = new Map(doc.mounts.map((m) => [m.id, m.component]));
    for (const socket of ammoSockets(doc, catalog, (id) =>
      parts.get(mounts.get(id)!),
    )) {
      if (!socket.outside) continue;
      weapons++;
      const reach = outsideReachM(hull.hull, socket),
        [x0, y0] = socket.minM,
        [x1, y1] = socket.maxM;
      let found = false;
      for (let x = x0 - reach; x <= x1 + reach && !found; x += 0.25)
        for (let y = y0 - reach; y <= y1 + reach && !found; y += 0.25)
          found =
            reachesFromOutside(socket, [x, y], reach) &&
            !evaBodyBlocked(hull, [x, y], new Set());
      if (!found) missed.push(`${doc.id} ${socket.mountId}`);
    }
  }
  expect(weapons).toBeGreaterThan(20);
  expect(missed).toEqual([]);
});
