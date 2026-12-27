import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { castEvaHullBeam, prefabEvaModel } from "./eva";
import { hullHoles, settleHullHit } from "./hull-holes";
import {
  applyVoxelDamageDelta,
  voxelCellKey,
  type VoxelCoord,
} from "./ship-voxel-damage";
import { ARMOUR_HP } from "./structure-strike";

const model = prefabEvaModel(
  prefabById("rj.m.marauder")!,
  defaultPrefabComponentCatalog(),
);
const contact = (y: number) =>
  castEvaHullBeam(
    model,
    { x: 0, y: 0, heading: 0 },
    [model.radiusM + 5, y],
    -Math.PI / 2,
    model.radiusM * 2 + 10,
  )!.point as [number, number];

/** A hull that keeps its damage the way the server does. */
function hull() {
  const cells = new Map<string, VoxelCoord & { integrity: number }>();
  return {
    cells,
    hit(y: number, physical: number) {
      const result = settleHullHit(
        model,
        contact(y),
        physical,
        cells.values(),
        [1, 0],
      )!;
      for (const { cell, loss } of result.losses) {
        const key = voxelCellKey(cell);
        cells.set(key, {
          ...cell,
          integrity: applyVoxelDamageDelta(
            cells.get(key)?.integrity ?? 1,
            loss,
          ),
        });
      }
      return result;
    },
  };
}

test("small shots around one place wear it down to a hole, and then pass through it", () => {
  const h = hull(),
    shot = ARMOUR_HP.hull / 4;
  const spread = [0, 0.2, -0.2, 0.1];
  for (const y of spread) expect(h.hit(y, shot).penetration).toBe(0);
  expect(h.cells.size).toBe(1);
  expect(hullHoles(h.cells.values())).toHaveLength(1);
  expect(h.hit(0, shot)).toMatchObject({
    absorbed: 0,
    penetration: shot,
    losses: [],
  });
  // Half a metre further on, the hull still holds.
  expect(h.hit(0.6, shot)).toMatchObject({ absorbed: shot, penetration: 0 });
  expect(h.cells.size).toBe(2);
});

test("a heavy hit tears several holes, never more than a metre of hull", () => {
  const holes = (physical: number) => {
    const h = hull();
    h.hit(0, physical);
    return hullHoles(h.cells.values()).length;
  };
  expect(holes(ARMOUR_HP.hull - 1)).toBe(0);
  expect(holes(ARMOUR_HP.hull)).toBe(1);
  expect(holes(ARMOUR_HP.hull * 2)).toBe(2);
  expect(holes(5200)).toBe(4);
  // Only the place that was struck takes force out of the shot.
  expect(hull().hit(0, 5200).penetration).toBe(5200 - ARMOUR_HP.hull);
});

test("broken cells side by side are one hole", () => {
  const cell = (vy: number, integrity = 0) => ({
    deckIndex: 0,
    vx: 0,
    vy,
    vz: 9,
    integrity,
  });
  expect(hullHoles([cell(0), cell(1), cell(3)])).toHaveLength(1);
  expect(hullHoles([cell(0), cell(4), cell(9, 0.2)])).toHaveLength(2);
});

test.each(["fed.s.sentinel", "rj.s.jackal-plan", "fed.l.bastion-plan"])(
  "concentrated fire cuts four separate plates on %s before passing through",
  (id) => {
    const hull = prefabEvaModel(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    );
    const cells = new Map<string, VoxelCoord & { integrity: number }>();
    const shoot = () =>
      settleHullHit(
        hull,
        [0, 0],
        ARMOUR_HP.hull,
        cells.values(),
        [0, -1],
        true,
      )!;
    for (let i = 1; i <= 4; i++) {
      const shot = shoot();
      expect(shot.absorbed).toBe(ARMOUR_HP.hull);
      cells.set(voxelCellKey(shot.cell), { ...shot.cell, integrity: 0 });
      expect(hullHoles(cells.values())).toHaveLength(i);
    }
    expect(shoot()).toMatchObject({ absorbed: 0, penetration: ARMOUR_HP.hull });
  },
);
