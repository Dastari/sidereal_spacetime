import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StationFacing } from "@sidereal/content/station-wayfinding";

/**
 * A wall as the camera has it: whole, or cut low in front of the player (then
 * the camera stands behind it), or cut low on the far side of the player.
 */
export type WallState = "whole" | "cut" | "far";
/** A sign that hangs on a whole wall, or one that stands on top of a cut one. */
export interface WallPart {
  wall: StationFacing;
  when: "whole" | "cut";
}
export interface WallRange extends WallPart {
  /** Its vertices in the mesh. */
  from: number;
  to: number;
}

/**
 * Signs of a room share one mesh, so one of them is taken away by shrinking it
 * to a point: nothing is built again and nothing ever turns.
 */
export function createWallParts(
  mesh: Mesh,
  positions: readonly number[],
  parts: readonly WallRange[],
) {
  const drawn = new Float32Array(positions),
    shown = parts.map(() => true);
  return {
    /** True if a sign came or went. */
    show(state: (wall: StationFacing) => WallState) {
      let changed = false;
      parts.forEach(({ wall, when, from, to }, i) => {
        const on = state(wall) === when;
        if (on === shown[i]) return;
        shown[i] = on;
        changed = true;
        for (let v = from * 3; v < to * 3; v++)
          drawn[v] = positions[on ? v : from * 3 + (v % 3)]!;
      });
      if (changed) mesh.updateVerticesData(VertexBuffer.PositionKind, drawn);
      return changed;
    },
  };
}
