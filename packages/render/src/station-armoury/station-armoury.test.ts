import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { armouryLooks, isArmouryGear } from "@sidereal/content/gear-sets";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { DRONE_TYPES } from "@sidereal/sim/drones";
import {
  armouryOf,
  armourySpare,
  stockArmoury,
} from "@sidereal/sim/station-armoury";
import { stationStructure } from "@sidereal/sim/station-structure";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import {
  armouryFittings,
  armouryGoods,
  attachStationArmoury,
  drawArmouryGoods,
  loadArmouryGoods,
  type GoodModels,
} from "./goods";

const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
const engine = new NullEngine(),
  scene = new Scene(engine);
scene.useRightHandedSystem = true;
let models: GoodModels;
beforeAll(async () => {
  const file = readFileSync(
    new URL(
      "../../../../assets/runtime/station/armoury-r001/goods.glb",
      import.meta.url,
    ),
  );
  models = await loadArmouryGoods(
    scene,
    `data:model/gltf-binary;base64,${file.toString("base64")}`,
  );
});
afterAll(() => engine.dispose());

test("all gear of the game stands in the armoury, once, and can be seen", () => {
  const places = [...armouryOf(station).values()],
    goods = places.flatMap((p) => p.goods);
  expect(
    goods.flatMap((g) => g.entries.flatMap((e) => e.items)).sort(),
  ).toEqual(
    INVENTORY_DEFINITIONS.filter(isArmouryGear)
      .map((d) => d.id)
      .sort(),
  );
  expect(goods.filter((g) => g.part === "none")).toEqual([]);
  expect(goods.map((g) => g.id).filter((id) => !models.has(id))).toEqual([]);
  expect(DRONE_TYPES.filter((t) => !models.has(`drone:${t}`))).toEqual([]);
  expect(armouryGoods(station, models)).toHaveLength(
    goods.length + DRONE_TYPES.length,
  );
});

test("something new gets a place by itself, and is never lost when all is full", () => {
  const looks = [
    ...armouryLooks(),
    ...Array.from({ length: 300 }, (_, i) => ({
      id: `new-${i}`,
      name: `New ${i}`,
      as: (["long", "small", "figure"] as const)[i % 3]!,
      special: false,
      wide: false,
      entries: [],
    })),
  ];
  const stocked = stockArmoury(station.furnish!, "armoury", looks).flatMap(
    ({ goods }) => goods.map(({ id }) => id),
  );
  expect(stocked.sort()).toEqual(looks.map(({ id }) => id).sort());
});

test("a gun has a shining back behind it, a free place a plate", () => {
  const spare = armourySpare(station),
    fittings = armouryFittings(station);
  expect(fittings.filter(({ id }) => id === "reserved")).toHaveLength(
    spare.length,
  );
  const guns = new Set(
    [...armouryOf(station).values()].flatMap(({ goods }) =>
      goods
        .filter(({ place }) => place.hold === "upright")
        .map(({ place }) => place.piece),
    ),
  );
  expect(fittings.filter(({ id }) => id.startsWith("back:"))).toHaveLength(
    guns.size,
  );
  expect(spare.some(({ id }) => guns.has(id))).toBe(false);
});

test("things keep inside their case and face the camera's side", () => {
  const matrices = new Map(armouryGoods(station, models).map((g) => [g.id, g]));
  for (const { goods } of armouryOf(station).values())
    for (const { id, place } of goods) {
      if (place.hold === "worn") continue;
      const { matrix } = matrices.get(id)!,
        { lit, glow } = models.get(id)!,
        [w, h, d] = place.box,
        point = new Vector3();
      const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity];
      for (const { positions } of [lit!, ...(glow ? [glow] : [])])
        for (let i = 0; i < positions!.length; i += 3) {
          Vector3.TransformCoordinatesToRef(
            Vector3.FromArray(positions!, i),
            matrix,
            point,
          );
          [point.x, point.y, point.z].forEach((v, axis) => {
            min[axis] = Math.min(min[axis]!, v);
            max[axis] = Math.max(max[axis]!, v);
          });
        }
      expect(max[0]! - min[0]!, id).toBeLessThan(w + 0.01);
      expect(min[2]!, id).toBeGreaterThan(-place.at[1] - d / 2 - 0.01);
      expect(max[2]!, id).toBeLessThan(-place.at[1] + d / 2 + 0.01);
      expect(min[1]!, id).toBeGreaterThan(place.heightM - 0.01);
      expect(max[1]!, id).toBeLessThan(place.heightM + h + 0.01);
    }
});

test("the room draws them all in a few meshes, within its share of triangles", () => {
  const meshes = drawArmouryGoods(
    scene,
    new TransformNode("room", scene),
    station,
    models,
    {
      lit: new PBRMaterial("lit", scene),
      glow: new PBRMaterial("glow", scene),
    },
  );
  expect(meshes.length).toBeLessThanOrEqual(20);
  expect(
    meshes.reduce((sum, m) => sum + m.getTotalIndices() / 3, 0),
  ).toBeLessThan(200_000);
});

test("the models are asked for once, when the room is first seen", async () => {
  const listeners = new Set<(rooms: ReadonlySet<string>) => void>();
  let node = new TransformNode("armoury", scene);
  const load = vi.fn(async () => models);
  const armoury = attachStationArmoury(
    scene,
    {
      station,
      rooms: {
        node: (id: string) => (id === "armoury" ? node : undefined),
        onVisible(listener: (rooms: ReadonlySet<string>) => void) {
          listeners.add(listener);
          listener(new Set());
          return () => listeners.delete(listener);
        },
      },
    } as never,
    load,
  );
  const see = (...rooms: string[]) =>
    listeners.forEach((listener) => listener(new Set(rooms)));
  see("gunsmith");
  expect(load).not.toHaveBeenCalled();
  see("armoury", "gunsmith");
  see("armoury");
  await armoury.ready();
  see("armoury");
  expect(load).toHaveBeenCalledTimes(1);
  expect(node.getChildMeshes().length).toBeGreaterThan(0);
  // The first picture of the game waits for every part, also for those in rooms
  // that are out of sight: nothing here may need to be drawn to become ready.
  node.setEnabled(false);
  const meshes = node.getChildMeshes();
  for (const { material, name } of meshes)
    expect(material!.getActiveTextures(), name).toEqual([]);
  // Babylon fetches a table of its own for lit surfaces.
  await vi.waitFor(() =>
    expect(meshes.filter((mesh) => !mesh.isReady(true))).toHaveLength(0),
  );
  // The room is released when the player is far away. It comes back complete.
  node.dispose();
  node = new TransformNode("armoury", scene);
  see("gunsmith");
  expect(node.getChildMeshes()).toHaveLength(0);
  see("armoury");
  await armoury.ready();
  expect(node.getChildMeshes()).toHaveLength(meshes.length);
  expect(load).toHaveBeenCalledTimes(1);
  armoury.dispose();
  expect(node.getChildMeshes()).toHaveLength(0);
  expect(listeners.size).toBe(0);
});
