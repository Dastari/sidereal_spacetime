import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { SHIP_PLANS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { GUN_LOCKER_DESIGN } from "@sidereal/sim/gun-locker";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { expect, it } from "vitest";
import { gunLockersOf, hung } from "./ship-racks";

const catalog = defaultPrefabComponentCatalog();

it("finds every gun locker of a ship under the name it is drawn with", () => {
  for (const doc of SHIP_PLANS) {
    const drawn = prefabShipObjects(doc, catalog)
        .filter((o) => o.designId === GUN_LOCKER_DESIGN)
        .map((o) => o.drawnAs ?? o.id),
      found = [...gunLockersOf(doc, catalog).values()].map((l) => l.drawnAs);
    expect(found.sort(), doc.id).toEqual(drawn.sort());
  }
  expect(gunLockersOf(prefabById("fed.l.bastion-plan")!, catalog).size).toBe(5);
});

it("stands a gun on its stock, with the grip towards the glass", () => {
  // As it is baked: the muzzle at -x, the grip hanging down.
  const muzzle = [-0.5, 0.2, 0],
    stock = [0.4, 0.2, 0],
    grip = [0.1, -0.3, 0.05],
    lit = new VertexData();
  lit.positions = [...muzzle, ...stock, ...grip];
  const seat = hung({ lit })!,
    [top, foot, front] = [muzzle, stock, grip].map((at) =>
      Vector3.TransformCoordinates(Vector3.FromArray(at), seat),
    );
  expect(top!.y).toBeGreaterThan(0.6);
  expect(foot!.y).toBeCloseTo(0);
  expect(front!.z).toBeGreaterThan(top!.z + 0.1);
});
