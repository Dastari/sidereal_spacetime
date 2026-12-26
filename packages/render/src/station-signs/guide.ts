import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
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

const CHEVRON_PITCH_M = 1.6;
/** Metres the light runs along the line in a second, and between two lights. */
const RUN_MPS = 7,
  RUN_GAP_M = 14;

/** How bright the arrow `s` metres along the way is at a moment, 0 to 1. */
export function guidePulse(s: number, seconds: number, still: boolean) {
  if (still) return 0.85;
  const behind =
    (((seconds * RUN_MPS - s) % RUN_GAP_M) + RUN_GAP_M) % RUN_GAP_M;
  return 0.45 + 0.55 * Math.max(0, 1 - behind / 6) ** 2;
}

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
  const rooms = new Map<
    string,
    { out: SignQuads; arrows: { from: number; to: number; s: number }[] }
  >();
  const tint = signColor(color),
    edge = signColor("#0b1018", 0.9),
    light = signColor("#ffffff");
  // First the ways, then the arrows, so no way covers another's arrows.
  for (const pass of ["edge", "line", "arrows"] as const)
    for (const guide of guides) {
      let walked = 0;
      for (const leg of guide.legs) {
        const points = chamferWay(
          leg.points.map((p): StationPoint => [...p]),
          0.8,
        );
        const length = wayLength(points);
        if (length < 0.2) continue;
        const z = floorZ(leg.deck, leg.room);
        const room = rooms.get(leg.room) ?? {
          out: new SignQuads(atlas),
          arrows: [],
        };
        rooms.set(leg.room, room);
        if (pass === "edge") ribbon(room.out, points, 0.74, edge, z, 0, 0.1);
        else if (pass === "line") ribbon(room.out, points, 0.52, tint, z);
        else
          for (
            let s = CHEVRON_PITCH_M - (walked % CHEVRON_PITCH_M);
            s < length;
            s += CHEVRON_PITCH_M
          ) {
            const { p, dir } = pathAt(points, s);
            const page = new SignPage(
              room.out,
              [p[0], p[1], z],
              [dir[1], -dir[0], 0],
              [dir[0], dir[1], 0],
            );
            const from = room.out.colors.length / 4;
            page.mark("up", 0, 0, 0.4, 0.46, light);
            room.arrows.push({
              from,
              to: room.out.colors.length / 4,
              s: walked + s,
            });
          }
        walked += length;
      }
    }
  const parts = [...rooms].flatMap(([room, { out, arrows }]) => {
    if (out.empty) return [];
    const data = new VertexData();
    const colors = new Float32Array(out.colors);
    data.positions = out.positions;
    data.normals = out.normals;
    data.uvs = out.uvs;
    data.uvs2 = out.uvs2;
    data.colors = colors;
    data.indices = out.indices;
    const mesh = new Mesh(`${name}-${room}`, scene);
    data.applyToMesh(mesh, true);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = true;
    // On top of the floor paint, below everything else.
    mesh.alphaIndex = -900;
    mesh.parent = parentOf(room);
    setMeshRole(mesh, "effect");
    mesh.freezeWorldMatrix();
    mesh.setEnabled(false);
    return [{ room, mesh, colors, arrows }];
  });
  let held = false;
  return {
    show(visible: ReadonlySet<string>) {
      for (const { room, mesh } of parts) mesh.setEnabled(visible.has(room));
    },
    update(seconds: number, still: boolean) {
      if (still && held) return;
      held = still;
      for (const { mesh, colors, arrows } of parts) {
        if (!mesh.isEnabled() && !still) continue;
        for (const { from, to, s } of arrows) {
          const level = guidePulse(s, seconds, still);
          for (let v = from; v < to; v++) colors[v * 4 + 3] = level;
        }
        mesh.updateVerticesData(VertexBuffer.ColorKind, colors);
      }
    },
    dispose() {
      for (const { mesh } of parts) mesh.dispose();
    },
  };
}
