/**
 * A room comes into view and goes out of it in a quarter of a second, with
 * everybody and everything in it (#771): a black box as large as the room, drawn
 * after all else, covers what is inside and nothing in front of it.
 */
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { setMeshRole } from "../mesh-roles";
import { stationSpaceRooms } from "./space-openings";

export const ROOM_FADE_S = 0.25;
/** Signs stand this far above the walls. */
const ABOVE_M = 0.6;
/** Off the planes of walls, ways and floors: a surface in one of them flickers. */
const OFF_PLANE_M = 0.007;
/** The outer face of a wall, with its trim, stands this far outside the room. */
const OUTSIDE_M = 0.2 + OFF_PLANE_M;

export function createRoomFade(
  scene: Scene,
  parent: TransformNode,
  station: CompiledStation,
) {
  const material = new StandardMaterial("station-room-fade", scene);
  material.disableLighting = true;
  material.diffuseColor = material.specularColor = Color3.Black();
  material.transparencyMode = Material.MATERIAL_ALPHABLEND;
  material.disableDepthWrite = true;
  const boxes: Mesh[] = [];
  const box = () => {
    const mesh = setMeshRole(
      CreateBox("station-room-fade", {}, scene),
      "effect",
    );
    mesh.parent = parent;
    mesh.material = material;
    mesh.isPickable = false;
    // After lamps, glass and signs, which all have to go with the room.
    mesh.alphaIndex = Infinity;
    mesh.setEnabled(false);
    boxes.push(mesh);
    return mesh;
  };
  // Made at once, so that no fade waits for the shader.
  material.isReady(box());
  /** How far each room is shown; 1 for one that stays. */
  let shares = new Map<string, number>(),
    visible: ReadonlySet<string> = new Set();
  return {
    /**
     * Moves on by `dt` seconds towards the rooms wanted; Infinity: at once. The
     * room of the player never fades. `visible`: the rooms to draw, the same set
     * while it does not change. True when the picture changed.
     */
    update(wanted: ReadonlySet<string>, own: string | undefined, dt: number) {
      const step = dt / ROOM_FADE_S,
        next = new Map<string, number>();
      let changed = false;
      for (const id of wanted) {
        const was = shares.get(id) ?? 0,
          share = id === own ? 1 : Math.min(1, was + step);
        next.set(id, share);
        changed ||= share !== was;
      }
      for (const [id, was] of shares)
        if (!wanted.has(id)) {
          if (was > step) next.set(id, was - step);
          changed = true;
        }
      shares = next;
      if (!changed) return false;
      if (
        visible.size !== next.size ||
        [...visible].some((id) => !next.has(id))
      )
        visible = new Set(next.keys());
      const fading = [...next].filter(
        ([id, share]) => share < 1 && station.rooms.get(id)?.kind !== "void",
      );
      for (const [i, [id, share]] of fading.entries()) {
        const { center, half, angle, from, to } = stationSpaceRooms(
            station,
            new Set([id]),
          )[0]!,
          top = to + ABOVE_M,
          // The edge of the floor shows below a room at the end of a deck.
          bottom =
            from -
            (station.plan.deckPitchM - station.plan.clearHeightM) -
            OFF_PLANE_M,
          [c, s] = [Math.cos(angle), Math.sin(angle)],
          deck = station.rooms.get(id)!.deck,
          at = (u: number, v: number) =>
            [center[0] + c * u - s * v, center[1] + s * u + c * v] as const,
          /** The outside of a wall, unless a room that shows has its other face. */
          outside = (axis: 0 | 1, side: 1 | -1) => {
            const along = half[1 - axis]!,
              out = side * (half[axis]! + 0.5);
            for (let t = 0.5 - along; t < along; t++) {
              const beyond = station.roomAt(
                deck,
                ...(axis ? at(t, out) : at(out, t)),
              );
              if (beyond && next.has(beyond.id)) return OFF_PLANE_M;
            }
            return OUTSIDE_M;
          },
          [u0, u1, v0, v1] = [
            -half[0] - outside(0, -1),
            half[0] + outside(0, 1),
            -half[1] - outside(1, -1),
            half[1] + outside(1, 1),
          ],
          [x, y] = at((u0 + u1) / 2, (v0 + v1) / 2),
          mesh = boxes[i] ?? box();
        mesh.position.set(x, (bottom + top) / 2, -y);
        mesh.scaling.set(u1 - u0, top - bottom, v1 - v0);
        mesh.rotation.y = angle;
        mesh.visibility = 1 - share;
        mesh.setEnabled(true);
      }
      for (const mesh of boxes.slice(fading.length)) mesh.setEnabled(false);
      return true;
    },
    get visible() {
      return visible;
    },
    dispose() {
      for (const mesh of boxes) mesh.dispose();
      material.dispose();
    },
  };
}
