import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  STATION_PLANS,
  STATION_CORE_PLAN,
  RETIRED_SHIPS,
  BASTION_REPAIR_FIT,
  FED_SENTINEL,
} from "@sidereal/content/prefabs";
import { WAYFARER_ACCESS_SOURCE } from "@sidereal/content/wayfarer-access-profile";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createPrefabShipView } from "../packages/render/src/prefab-ship/ship-view";
import { fleetAsset } from "../packages/render/src/prefab-ship/fleet-test-assets";
import {
  prefabDoorSpecs,
  interiorLeafM,
  AIRLOCK_LEAF_OFFSET_M,
  DOOR_FLOOR_M,
  DOOR_DECK_HEIGHT_M,
  AIRLOCK_FLIGHT_HEIGHT_M,
} from "../packages/render/src/prefab-ship/doors";
import { meshFaces } from "../packages/render/src/station/flat-overlaps";
import type { AuthoredRange } from "../packages/render/src/prefab-ship/wayfarer-authored-study";
import {
  around,
  box,
  compare,
  contact,
  report,
  type Finding,
  type Part,
} from "./placed-geometry-pairs";
/** npx tsx scripts/placed-geometry-ships.ts [prefab id ...]. No network
 * or graphics context. Canvas painting of labels does not change their mesh. */
type Placement = {
  role: string;
  positions: number[];
  normals: number[];
  indices: number[];
  paints: string[];
};
const findings: Finding[] = [];
const equipment = new Set([
  "equipment",
  "room-content",
  "engine-pod",
  "roof-module",
]);
const boundary = new Set([
  "wall",
  "post",
  "partition",
  "door-post",
  "wall-dressing",
  "bulkhead",
  "hull",
  "roof",
  "roof-skin",
  "roof-shoulder",
  "roof-plinth",
  "roof-joint",
  "hull-bay",
  "hull-corner",
  "hull-upper",
  "structure",
  "nose",
  "canopy",
  "glass",
]);
const stub: object = new Proxy(() => stub, {
  get: (_t, k) =>
    k === "then" ? undefined : k === Symbol.toPrimitive ? () => 0 : stub,
  apply: () => stub,
});
Object.assign(globalThis, {
  fetch: async (url: string) => {
    if (url.startsWith("/assets/ship-components/fleet/"))
      return fleetAsset(url);
    if (!url.startsWith("/assets/")) throw Error(url);
    return new Response(readFileSync("assets/runtime/" + url.slice(8)));
  },
  OffscreenCanvas: class {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      return stub;
    }
  },
});
const catalog = defaultPrefabComponentCatalog();
for (const doc of [
  ...PREFAB_SHIPS,
  ...SHIP_PLANS,
  ...STATION_PLANS,
  STATION_CORE_PLAN,
  ...RETIRED_SHIPS,
  FED_SENTINEL,
  BASTION_REPAIR_FIT,
  WAYFARER_ACCESS_SOURCE,
]) {
  // These two published variants share ids with the current stock designs.
  const id =
    doc === BASTION_REPAIR_FIT || doc === WAYFARER_ACCESS_SOURCE
      ? doc.id + "@" + doc.revision
      : doc.id;
  if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
  const start = performance.now();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  try {
    const view = await createPrefabShipView(scene, doc, {
      catalog,
      view: "deck",
      batch: false,
    });
    for (const mode of ["deck", "flight"] as const) {
      view.setView(mode);
      const place = id + "/" + mode;
      const objects = new Map<string, Placement>();
      for (const mesh of view.root.getChildMeshes()) {
        if (
          !(mesh instanceof Mesh) ||
          !mesh.isEnabled() ||
          !mesh.getTotalIndices() ||
          mesh.metadata?.role === "effect"
        )
          continue;
        const ranges: AuthoredRange[] = mesh.metadata?.authoredStudy
          ?.placementRanges ?? [
          {
            object: mesh.name,
            role: mesh.metadata?.role,
            indexStart: 0,
            indexCount: mesh.getTotalIndices(),
          },
        ];
        if (!ranges.some((r) => equipment.has(r.role) || boundary.has(r.role)))
          continue;
        for (const [i, faces] of meshFaces(mesh).entries())
          for (const r of ranges) {
            if (!equipment.has(r.role) && !boundary.has(r.role)) continue;
            // Several paints share the same placement. A submesh is not a separate item.
            const name =
              r.object
                .replace(/(\.glb):.*/, "$1")
                .replace(/^authored-study:.*,"([^"]+)"\]:out$/, "$1") +
              (i ? "#" + i : "");
            const a: Placement = objects.get(name) ?? {
              role: r.role,
              positions: [],
              normals: [],
              indices: [],
              paints: [],
            };
            const ids = new Map<number, number>();
            for (let j = r.indexStart; j < r.indexStart + r.indexCount; j++) {
              const vertex = faces.indices[j],
                n = vertex * 3;
              if (!ids.has(vertex)) {
                ids.set(vertex, a.positions.length / 3);
                for (let k = n; k < n + 3; k++) {
                  a.positions.push(faces.positions[k]);
                  a.normals.push(faces.normals[k]);
                }
                a.paints.push(faces.paint?.(vertex) ?? r.material ?? mesh.name);
              }
              a.indices.push(ids.get(vertex)!);
            }
            objects.set(name, a);
          }
      }
      const gear: Part[] = [],
        walls: Part[] = [],
        doors: Part[] = [];
      for (const [name, data] of objects)
        if (data.indices.length) {
          const p = around(name, {
            name,
            ...data,
            paint: (i) => data.paints[i],
          });
          if (equipment.has(data.role)) gear.push(p);
          else walls.push(p);
        }
      for (const door of prefabDoorSpecs(doc, catalog)) {
        if (mode === "flight" && !door.airlock) continue;
        const offset = door.exterior ? AIRLOCK_LEAF_OFFSET_M : 0;
        const x = door.center[0] + door.normal[0] * offset,
          y = door.center[1] + door.normal[1] * offset;
        // Pressure and interior leaves disappear at the jamb (doors.ts),
        // while the older outer panels still travel behind their frame.
        const width = door.airlock
          ? Math.min(door.span / 2, mode === "deck" ? 0.69 : 0.82)
          : interiorLeafM(door.span);
        const height =
          mode === "flight" ? AIRLOCK_FLIGHT_HEIGHT_M : DOOR_DECK_HEIGHT_M;
        doors.push(
          box(
            door.id,
            x,
            y,
            DOOR_FLOOR_M,
            (door.exterior && !door.airlock ? 4 : 2) * width,
            0.14,
            DOOR_FLOOR_M + height,
            !!door.along[1],
          ),
        );
      }
      for (const [i, a] of gear.entries()) {
        if (
          !a.name.startsWith("module.airlock.") &&
          !a.name.startsWith("module.cargo-door.")
        )
          for (const door of doors) {
            const hit = contact(a, door);
            if (hit.depth > 0.001)
              findings.push({
                place,
                kind: "door",
                a: a.name,
                b: door.name,
                ...hit,
              });
          }
        for (const b of [...gear.slice(i + 1), ...walls])
          compare(place, a, b, findings);
      }
      console.error(
        place,
        gear.length,
        "items",
        walls.length,
        "structure",
        doors.length,
        "doors",
      );
    }
    view.dispose();
    console.error(id, Math.round(performance.now() - start), "ms");
  } finally {
    engine.dispose();
  }
}
report(findings);
