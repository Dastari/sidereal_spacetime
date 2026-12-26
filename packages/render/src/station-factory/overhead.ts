/** The line node already maps metres to X/-Z. Stamp both the hologram and
 * the finished structure from the same kit and animate only the latter. */
import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { FactoryLayout } from "@sidereal/sim/conveyor-layout";
import { walksOf, cranesOf, readCranes } from "@sidereal/sim/factory-overhead";
import { craneNow, cranePhase } from "@sidereal/sim/crane-work";
import { hallPlan } from "../albatross-hall";
import { createStationGeometry } from "../station/geometry";
import { createStationMaterials, stationRoomRow } from "../station/materials";
import { createStationKit } from "../station-kit/kit-file";
import { stationFurnishPiece } from "../station-furnish/game-furnish";
import {
  stationFurnishRow,
  stationFurnishPaintSets,
} from "../station-furnish/furnish";
import { gantryRows, craneRows } from "../gantry-rows";
import { attachStationCranes, BRIDGE_PIECES } from "../cranes";

export function drawOverhead(
  scene: Scene,
  parent: TransformNode,
  layout: FactoryLayout,
  track: (mesh: AbstractMesh) => void,
) {
  if (!layout.overhead?.length) return;
  const node = new TransformNode("line overhead", scene);
  node.parent = parent;
  const gantries = walksOf(layout),
    cranes = cranesOf(layout);
  const plan = {
    ...hallPlan,
    rooms: [{ ...hallPlan.rooms[0]!, id: "line", wing: "ship" }],
    wings: [{ ...hallPlan.wings[0]!, id: "ship" }],
    gantries,
    cranes,
  };
  const rows = [...gantries.flatMap(gantryRows), ...cranes.flatMap(craneRows)];
  const ids = new Set(rows.map((r) => r[0]));
  if (cranes.length) for (const id of BRIDGE_PIECES) ids.add(id);
  if (cranes.some((c) => c.kind === "jib"))
    for (const id of ["crane.jib.arm", "crane.jib.trolley"]) ids.add(id);
  let materials: ReturnType<typeof createStationMaterials> | undefined;
  let moving: ReturnType<typeof attachStationCranes> | undefined;
  let previous: string | undefined,
    jobs = readCranes();
  void Promise.all([...ids].map((id) => stationFurnishPiece(id)))
    .then((pieces) => {
      if (node.isDisposed() || scene.isDisposed || pieces.some((p) => !p))
        return;
      const kit = createStationKit(
        pieces.filter((p) => !!p),
        stationFurnishRow,
      );
      const geometry = createStationGeometry(
        stationRoomRow(plan, plan.rooms[0]!),
      );
      for (const [id, x, y, z, deg] of rows)
        kit.stamp(geometry, id, x, y, z, (deg * Math.PI) / 180);
      geometry.light([], 0.83);
      materials = createStationMaterials(
        scene,
        plan,
        stationFurnishPaintSets(),
        "federation",
      );
      const fixed = geometry.build("line overhead", scene)!;
      fixed.parent = node;
      fixed.material = materials.solid;
      moving = attachStationCranes(
        scene,
        {
          station: { plan },
          materials,
          rooms: { node: () => node, visible: new Set(["line"]) },
        },
        undefined,
        undefined,
        kit,
      );
      moving.update([], [], 0);
      node.getChildMeshes().forEach(track);
    })
    .catch((error) => console.error("Cannot draw overhead equipment", error));
  return {
    update(json: string | undefined, now: bigint, dt: number) {
      if (!moving) return 0;
      if (previous !== json) jobs = readCranes((previous = json));
      moving.update(
        cranes.flatMap((c) => {
          const job = jobs.find((j) => j.id === c.id);
          return job
            ? [
                {
                  craneId: c.id,
                  phase: cranePhase(
                    job.on,
                    job.note !== "No power",
                    job.run,
                    job.note,
                  ),
                  pose: craneNow(c, job.run, now),
                },
              ]
            : [];
        }),
        [],
        dt,
      );
      return 1;
    },
    dispose() {
      moving?.dispose();
      node.dispose();
      materials?.dispose();
    },
  };
}
