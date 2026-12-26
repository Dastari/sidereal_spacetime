import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationGuide } from "@sidereal/content/station-wayfinding";
import { chamferWay, wayLength } from "@sidereal/content/station-wayfinding";
import { pathAt } from "@sidereal/sim/station-floor-signs";
import { setMeshRole } from "../mesh-roles";
import { ribbon } from "./floor";
import { SignPage, SignQuads, signColor } from "./quads";
import type { SignAtlas } from "./atlas";
import { DISPLAY_ATTRIBUTE } from "./display";

const CHEVRON_PITCH_M = 1.6;
/** Metres the light runs along the line in a second, and between two lights. */
const RUN_MPS = 7,
  RUN_GAP_M = 14;

/** Seconds until the next light passes: the shader runs them (`SignDisplay`). */
export const LINE_ROUND_S = RUN_GAP_M / RUN_MPS;
/** When in that time the light is at the arrow `s` metres along the way, 0 to 1. */
const turnAt = (s: number) =>
  (((s % RUN_GAP_M) + RUN_GAP_M) % RUN_GAP_M) / RUN_GAP_M;

/**
 * A lit way along the floor: one mesh for each room it passes. Used for the way
 * a player asked the map for, and in red for the way out in an alarm.
 */
export function createGuideLine(
  scene: Scene,
  name: string,
  guides: readonly StationGuide[],
  color: string,
  atlas: SignAtlas,
  material: StandardMaterial,
  floorZ: (deck: number, room: string) => number,
  /** The wing of a room: the ways are in its frame. */
  parentOf: (room: string) => TransformNode,
) {
  const rooms = new Map<string, SignQuads>();
  const tint = signColor(color),
    edge = signColor("#0b1018", 0.9),
    light = signColor("#ffffff");
  // Where two ways run on as one, one row of arrows is enough.
  const placed = new Map<string, StationPoint[]>();
  // First the ways, then the arrows, so no way covers another's arrows.
  for (const pass of ["edge", "line", "arrows"] as const)
    for (const guide of guides) {
      let walked = guide.fromM ?? 0;
      for (const leg of guide.legs) {
        const points = chamferWay(
          leg.points.map((p): StationPoint => [...p]),
          0.8,
        );
        const length = wayLength(points);
        if (length < 0.2) continue;
        const z = floorZ(leg.deck, leg.room);
        const out = rooms.get(leg.room) ?? new SignQuads(atlas);
        rooms.set(leg.room, out);
        if (pass === "edge") ribbon(out, points, 0.74, edge, z, 0, 0.1);
        else if (pass === "line") ribbon(out, points, 0.52, tint, z);
        else
          for (
            let s = CHEVRON_PITCH_M - (Math.abs(walked) % CHEVRON_PITCH_M);
            s < length;
            s += CHEVRON_PITCH_M
          ) {
            const { p, dir } = pathAt(points, s),
              near = placed.get(leg.room) ?? [];
            if (
              near.some(
                ([x, y]) =>
                  Math.hypot(x - p[0], y - p[1]) < CHEVRON_PITCH_M / 2,
              )
            )
              continue;
            placed.set(leg.room, [...near, [p[0], p[1]]]);
            const page = new SignPage(
              out,
              [p[0], p[1], z],
              [dir[1], -dir[0], 0],
              [dir[0], dir[1], 0],
            );
            out.turn = turnAt(walked + s);
            page.mark("up", 0, 0, 0.4, 0.46, light);
            out.turn = -1;
          }
        walked += length;
      }
    }
  const parts = [...rooms].flatMap(([room, out]) => {
    if (out.empty) return [];
    const data = new VertexData();
    data.positions = out.positions;
    data.normals = out.normals;
    data.uvs = out.uvs;
    data.uvs2 = out.uvs2;
    data.colors = out.colors;
    data.indices = out.indices;
    const mesh = new Mesh(`${name}-${room}`, scene);
    data.applyToMesh(mesh);
    mesh.setVerticesData(DISPLAY_ATTRIBUTE, out.display, false, 3);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = true;
    // On top of the floor paint, below everything else.
    mesh.alphaIndex = -900;
    mesh.parent = parentOf(room);
    setMeshRole(mesh, "effect");
    mesh.freezeWorldMatrix();
    mesh.setEnabled(false);
    return [{ room, mesh }];
  });
  return {
    show(visible: ReadonlySet<string>) {
      for (const { room, mesh } of parts) mesh.setEnabled(visible.has(room));
    },
    dispose() {
      for (const { mesh } of parts) mesh.dispose();
    },
  };
}
