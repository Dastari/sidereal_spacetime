import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { SHIP_PLANS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  FINDS_SHELF_DESIGN,
  GUN_LOCKER_DESIGN,
  SHOWING_STORAGE,
} from "@sidereal/sim/gun-locker";
import { FITTED_STORAGE } from "@sidereal/sim/fitted-storage";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { expect, it } from "vitest";
import { hung, seatIn, showingStorageOf } from "./ship-racks";

const catalog = defaultPrefabComponentCatalog();

it("finds every gun locker and shelf of a ship under the name it is drawn with", () => {
  for (const doc of SHIP_PLANS) {
    const drawn = prefabShipObjects(doc, catalog)
        .filter((o) => SHOWING_STORAGE.has(o.designId ?? ""))
        .map((o) => o.drawnAs ?? o.id),
      found = [...showingStorageOf(doc, catalog).values()].map(
        (l) => l.drawnAs,
      );
    expect(found.sort(), doc.id).toEqual(drawn.sort());
  }
  const bastion = [
    ...showingStorageOf(prefabById("fed.l.bastion-plan")!, catalog).values(),
  ].map(({ design }) => design);
  expect(bastion.filter((d) => d === GUN_LOCKER_DESIGN)).toHaveLength(5);
  expect(bastion.filter((d) => d === FINDS_SHELF_DESIGN)).toHaveLength(1);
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

it("stands a thing on its own board of the shelf of finds, inside its bay", () => {
  const lit = new VertexData();
  // Larger than the bay in every direction.
  lit.positions = [-1, -1, -1, 1, 1, 1];
  const places = FITTED_STORAGE[FINDS_SHELF_DESIGN]!.policy.slots.map(
    ({ slotId }) => {
      const seat = seatIn(FINDS_SHELF_DESIGN, slotId, { lit })!,
        ends = [0, 3].map((i) =>
          Vector3.TransformCoordinates(
            Vector3.FromArray(lit.positions!, i),
            seat,
          ),
        );
      for (const { x, y, z } of ends) {
        expect(Math.abs(x)).toBeLessThan(0.722);
        expect(y).toBeLessThan(0.932);
        expect(Math.abs(z)).toBeLessThan(0.22);
      }
      return [
        Math.sign(Math.round(ends[0]!.add(ends[1]!).x * 10)),
        Math.min(ends[0]!.y, ends[1]!.y) > 0.5 ? "upper" : "lower",
      ];
    },
  );
  expect(places).toEqual(
    ["upper", "lower"].flatMap((board) => [-1, 0, 1].map((x) => [x, board])),
  );
  expect(seatIn(FINDS_SHELF_DESIGN, "elsewhere", { lit })).toBeUndefined();
});
