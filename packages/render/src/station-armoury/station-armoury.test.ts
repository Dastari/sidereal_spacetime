import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  factionUnique,
  UNIQUE_FACTIONS,
} from "@sidereal/content/faction-uniques";
import { publicFactionName } from "@sidereal/content/faction-emblems";
import { armouryLooks, isArmouryGear } from "@sidereal/content/gear-sets";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { placedShopPieces } from "@sidereal/content/station-shop-pieces";
import { DRONE_TYPES } from "@sidereal/sim/drones";
import {
  armouryOf,
  armourySpare,
  stockArmoury,
  uniquesRacks,
} from "@sidereal/sim/station-armoury";
import { stationRacks } from "@sidereal/sim/station-racks";
import {
  stationStructure,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { armourySources } from "../../../../scripts/art_library/station_armoury/sources";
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
let models: GoodModels, file: Buffer;
const AGAIN =
  "Whoever merges items runs `npx tsx scripts/art_library/station_armoury/bake.ts` and then " +
  "`python3 scripts/art_library/station_armoury/pack.py`; nothing has to change in the code";
beforeAll(async () => {
  file = readFileSync(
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
  expect(
    goods.filter((g) => g.part === "none").map((g) => g.id),
    "No free place in the armoury for these. Add stands, lockers or racks in armoury() of " +
      "scripts/art_library/station_furnish/rooms.py and run dress.py there",
  ).toEqual([]);
  expect(
    [...goods.map((g) => g.id), ...DRONE_TYPES.map((t) => `drone:${t}`)].filter(
      (id) => !models.has(id),
    ),
    "The armoury has no model of these yet. " + AGAIN,
  ).toEqual([]);
  expect(armouryGoods(station, models)).toHaveLength(
    goods.length + DRONE_TYPES.length,
  );
});

test("no model in the armoury is older than the item it shows", () => {
  const { nodes } = JSON.parse(
      file.subarray(20, 20 + file.readUInt32LE(12)).toString(),
    ) as { nodes: { name: string; extras?: { source?: string } }[] },
    baked = new Map(nodes.map((n) => [n.name, n.extras?.source]));
  expect(
    Object.entries(armourySources())
      .filter(([id, source]) => baked.has(id) && baked.get(id) !== source)
      .map(([id]) => id),
    "These items have a newer model than the armoury shows. " + AGAIN,
  ).toEqual([]);
});

test("each faction has its eight Uniques on one rack, and two racks are free", () => {
  const racks = uniquesRacks(station.furnish!, "armoury"),
    crates = armouryOf(station);
  expect(racks).toHaveLength(Object.keys(UNIQUE_FACTIONS).length + 2);
  for (const { piece, faction } of racks) {
    const crate = crates.get(piece.id);
    if (!faction) {
      expect(crate).toBeUndefined();
      continue;
    }
    expect(crate!.label).toBe(`${publicFactionName(faction)} Uniques`);
    expect(crate!.entries).toHaveLength(8);
    for (const { id } of crate!.entries)
      expect(factionUnique(id)?.faction).toBe(faction);
    // Each on a hook of its own.
    expect(new Set(crate!.goods.map(({ place }) => place.slot)).size).toBe(8);
  }
});

test("figures have places to spare for the next clothes", () => {
  const stands = placedShopPieces(station.furnish!, "armoury").pieces.filter(
      ({ kind }) => kind === "mannequin",
    ).length,
    figures = armouryLooks().filter(({ as }) => as === "figure").length;
  expect(stands - figures).toBeGreaterThanOrEqual(6);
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
  const signed = new Set(
    uniquesRacks(station.furnish!, "armoury").map(({ piece }) => piece.id),
  );
  expect(fittings.filter(({ id }) => id === "reserved")).toHaveLength(
    spare.filter(({ id }) => !signed.has(id)).length,
  );
  const guns = new Set(
    [...armouryOf(station).values()].flatMap(({ goods }) =>
      goods
        .filter(({ place }) => ["rack", "wall-case"].includes(place.kind))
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
  const { meshes } = drawArmouryGoods(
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
  ).toBeLessThan(260_000);
});

test("a place in a rack shows what hangs in it now", async () => {
  const node = new TransformNode("armoury", scene),
    armoury = attachStationArmoury(
      scene,
      {
        station,
        rooms: {
          node: () => node,
          onVisible(listener: (rooms: ReadonlySet<string>) => void) {
            listener(new Set(["armoury"]));
            return () => {};
          },
        },
      } as never,
      async () => models,
    );
  await armoury.ready();
  const rack = stationRacks(station).get("armoury/rack.gun-1")!,
    [first, second] = rack.slots,
    of = (own: boolean) =>
      node
        .getChildMeshes()
        .filter((m) => m.name.startsWith("armoury-goods:racks") === own),
    /** Faces with a size, over all meshes. */
    faces = (own: boolean) =>
      of(own).reduce((sum, mesh) => {
        const f = mesh.getIndices()!;
        let n = 0;
        for (let i = 0; i < f.length; i += 3)
          if (f[i] !== f[i + 1] || f[i] !== f[i + 2]) n++;
        return sum + n;
      }, 0),
    look = (slot: typeof first, definitionId: string) => ({
      rackId: rack.id,
      slotId: slot!.spec.slotId,
      definitionId,
    }),
    size = (id: string) => {
      const { lit, glow } = models.get(id)!;
      return ((lit?.indices?.length ?? 0) + (glow?.indices?.length ?? 0)) / 3;
    };
  const all = faces(false),
    draws = of(false).length;
  // Taken: its faces are gone and nothing is drawn in its stead.
  armoury.racks([look(first, "")]);
  expect(all - faces(false)).toBe(size(first!.good.id));
  expect(of(true)).toHaveLength(0);
  // Somebody's own gun in one place, and a second place empty.
  const mine = stationRacks(station).get("armoury/rack.gun-2")!.slots[0]!;
  armoury.racks([look(first, mine.stock!.definitionId), look(second, "")]);
  expect(all - faces(false)).toBe(size(first!.good.id) + size(second!.good.id));
  expect(faces(true)).toBe(size(mine.good.id));
  expect(of(true).length).toBeLessThanOrEqual(2);
  // It hangs on the hook, not beside it.
  const { min, max } = node.getHierarchyBoundingVectors(true, (m) =>
      m.name.startsWith("armoury-goods:racks"),
    ),
    { at, box } = first!.good.place,
    [x, y] = wingToStation(rack.crate.wing, [...at]);
  expect(
    Math.hypot((min.x + max.x) / 2 - x, (min.z + max.z) / 2 + y),
  ).toBeLessThan(box[2]);
  // As the station keeps it: the picture is whole again.
  armoury.racks([]);
  expect(faces(false)).toBe(all);
  expect(of(true)).toHaveLength(0);
  expect(of(false)).toHaveLength(draws);
  // The faces of the models themselves were never touched.
  const stand = [...stationRacks(station).values()].find(
    (r) => r.policy.swapSlots,
  )!;
  armoury.racks(
    stand.slots
      .filter(({ stock }) => stock)
      .map(({ spec }) => ({
        rackId: stand.id,
        slotId: spec.slotId,
        definitionId: "",
      })),
  );
  expect(all - faces(false)).toBe(size(stand.slots[0]!.good.id));
  armoury.dispose();
  expect(node.getChildMeshes()).toHaveLength(0);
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
