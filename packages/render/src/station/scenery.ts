/** What stands round a station outside: the stone it was built into with its tanks and masts, and the loose
 * stone that drifts along with it (`StationFurnish.outside` and `drift`). */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { StationFurnish } from "@sidereal/content/station-furnish";
import type { StationSink } from "./geometry";
import type { StationPieceSet } from "./pieces";

/** How much of the light of day is left on old steel. */
export const WORN_LIGHT = 0.62;
/** Stones that move as one: a few such groups cost a few draws and never look like one block. */
const GROUPS = 4;
/** Metres and radians they wander, and the seconds for one round. */
const SWAY_M = 1.6,
  TURN = 0.035,
  ROUND_S = 95;

/** Everything that keeps its place. In the far version small things stay away. */
export function drawScenery(
  sink: StationSink,
  pieces: StationPieceSet,
  furnish: StationFurnish | undefined,
  far = false,
) {
  for (const row of furnish?.outside ?? [])
    if (!far || !/\.(lamp|flood|aerials|scars|rock\.e)/.test(row[0]))
      pieces.scenery?.(sink, row, far);
}

export interface StationDrift {
  frame(seconds: number): void;
}
/** `mesh` makes one mesh of what is drawn into its sink. */
export function createStationDrift(
  scene: Scene,
  parent: TransformNode,
  pieces: StationPieceSet,
  furnish: StationFurnish | undefined,
  mesh: (draw: (sink: StationSink) => void) => Mesh | undefined,
): StationDrift | undefined {
  const rows = furnish?.drift ?? [];
  if (!rows.length || !pieces.scenery) return;
  const groups = Array.from({ length: GROUPS }, (_, g) => {
    const own = rows.filter((_, i) => i % GROUPS === g);
    if (!own.length) return;
    // Each group turns about its own middle.
    const [x, y, z] = [1, 2, 3].map(
      (k) => own.reduce((sum, row) => sum + (row[k] as number), 0) / own.length,
    ) as [number, number, number];
    const node = new TransformNode(`station-drift:${g}`, scene);
    node.parent = parent;
    const made = mesh((sink) => {
      for (const row of own) pieces.scenery!(sink.at(-x, -y, -z), row);
    });
    if (made) made.parent = node;
    return { node, x, y, z, phase: g * 1.7 };
  });
  const drift = {
    frame(seconds: number) {
      for (const group of groups) {
        if (!group) continue;
        const t = (seconds / ROUND_S) * 2 * Math.PI + group.phase;
        group.node.position.set(
          group.x + SWAY_M * Math.sin(t),
          group.z + 0.5 * SWAY_M * Math.sin(0.7 * t),
          -(group.y + SWAY_M * Math.cos(0.8 * t)),
        );
        group.node.rotation.set(
          TURN * Math.sin(0.9 * t),
          TURN * Math.cos(0.6 * t),
          0,
        );
      }
    },
  };
  drift.frame(0);
  return drift;
}
