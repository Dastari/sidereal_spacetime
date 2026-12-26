/** The station crane kit in ship metres. Only the bridge hardware is visible
 * through the hatch. Cargo still comes from the actor's own deck projection. */
import type { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  HOLD_CRANE,
  HOLD_GANTRY,
  HOLD_WALK_OFFSET_M,
} from "@sidereal/content/gantry";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  KEYSTONE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { craneAtRest, craneRest, type CranePose } from "@sidereal/sim/crane";
import { createStationGeometry } from "./station/geometry";
import { createStationMaterials, stationRoomRow } from "./station/materials";
import { createStationKit } from "./station-kit/kit-file";
import { stationFurnishPiece } from "./station-furnish/game-furnish";
import {
  stationFurnishPaintSets,
  stationFurnishRow,
} from "./station-furnish/furnish";
import { gantryRows, craneRows } from "./gantry-rows";
import { attachStationCranes, BRIDGE_PIECES } from "./cranes";
import { setMeshRole } from "./mesh-roles";
import { addFarVersion } from "./screen-detail";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

const room = HOLD_CRANE.room,
  wing = HOLD_CRANE.wing;
// One local wing at the ship origin for the kit's paint table and transforms.
export const hallPlan: StationPlan = {
  schema: "sidereal.station-plan.v1",
  id: "albatross",
  revision: 1,
  name: "Albatross",
  status: "sample",
  districts: KEYSTONE_PLAN.districts,
  deckPitchM: 3,
  clearHeightM: 5.25,
  wings: [
    {
      id: wing,
      shape: "rect",
      origin: [0, 0],
      angleDeg: 0,
      bounds: [7, 1, 27, 10],
      decks: [0],
    },
  ],
  rooms: [
    {
      id: room,
      wing,
      deck: 0,
      rect: [7, 1, 27, 10],
      name: "Port hold",
      kind: "room",
      district: "works",
      code: "",
      access: "public",
      storeys: 1,
    },
  ],
  gantries: [HOLD_GANTRY],
  cranes: [HOLD_CRANE],
  joints: [],
  doors: [],
  links: [],
  berths: [],
  lanes: [],
  routes: [],
  fixtures: [],
};
const plan = hallPlan;
export async function attachHall(
  scene: Scene,
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
) {
  const rows = [...gantryRows(HOLD_GANTRY), ...craneRows(HOLD_CRANE)];
  const ids = new Set([...BRIDGE_PIECES, ...rows.map(([id]) => id)]);
  const pieces = await Promise.all(
    [...ids].map((id) => stationFurnishPiece(id)),
  );
  if (scene.isDisposed || parent.isDisposed() || pieces.some((p) => !p)) return;
  const kit = createStationKit(
    pieces.filter((p) => !!p),
    stationFurnishRow,
  );
  const node = new TransformNode("port-hold", scene),
    [ox, oy] = prefabOrigin(doc);
  node.parent = parent;
  node.position.set(oy, 3 / 16, ox);
  node.rotation.y = Math.PI / 2;
  const materials = createStationMaterials(
    scene,
    plan,
    stationFurnishPaintSets(),
    doc.theme,
  );
  const fixed = (lod: number) => {
    const geometry = createStationGeometry(
      stationRoomRow(plan, plan.rooms[0]!),
    );
    for (const [id, x, y, z, deg] of rows)
      kit.stamp(
        geometry,
        id,
        x,
        y + (id.startsWith("gantry.") ? HOLD_WALK_OFFSET_M : 0),
        z,
        (deg * Math.PI) / 180,
        { lod },
      );
    geometry.light([], 0.83);
    return geometry.build("hold-runways", scene)!;
  };
  const mesh = fixed(0),
    far = fixed(1);
  setMeshRole(mesh, "equipment");
  mesh.parent = node;
  mesh.material = materials.solid;
  addFarVersion(mesh, VertexData.ExtractFromMesh(far));
  far.dispose();
  const bridge = attachStationCranes(
    scene,
    {
      station: { plan },
      materials,
      rooms: { node: () => node, visible: new Set([room]) },
    },
    undefined,
    undefined,
    kit,
  );
  function draw(pose: CranePose, dt: number) {
    // The held mesh is the actual freight frame, not the station's stock crate.
    bridge.update(
      [
        {
          craneId: HOLD_CRANE.id,
          phase: pose.moving ? "processing" : "on",
          pose: { ...pose, holds: false },
        },
      ],
      [],
      dt,
    );
  }
  draw(craneAtRest(HOLD_CRANE, craneRest(HOLD_CRANE)), 0);
  return {
    draw,
    dispose() {
      bridge.dispose();
      node.dispose();
      materials.dispose();
    },
  };
}
