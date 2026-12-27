/** What stands round a station outside: the stone it was built into with its tanks and masts, and the loose
 * stone that drifts along with it (`StationFurnish.outside` and `drift`). */
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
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
  /** What lies on a roof that opens belongs to that roof. */
  roofAt: (x: number, y: number, z: number) => StationSink | undefined = () =>
    undefined,
) {
  for (const row of furnish?.outside ?? [])
    if (!far || !/\.(lamp|flood|aerials|scars|hoses|tarp)/.test(row[0]))
      pieces.scenery?.(roofAt(row[1], row[2], row[3]) ?? sink, row, far);
}

export interface StationDrift {
  /** Their meshes come from the rock of the station (`rock-view.ts`). */
  groups: readonly {
    node: TransformNode;
    middle: readonly [number, number, number];
    stones: readonly (readonly [number, number, number, number])[];
  }[];
  frame(seconds: number): void;
}
export function createStationDrift(
  scene: Scene,
  parent: TransformNode,
  furnish: StationFurnish | undefined,
): StationDrift | undefined {
  const rows = furnish?.drift ?? [];
  if (!rows.length) return;
  const groups = Array.from({ length: GROUPS }, (_, g) => {
    const own = rows.filter((_, i) => i % GROUPS === g);
    // Each group turns about its own middle.
    const middle = [1, 2, 3].map(
      (k) =>
        own.reduce((sum, row) => sum + (row[k] as number), 0) /
        (own.length || 1),
    ) as [number, number, number];
    const node = new TransformNode(`station-drift:${g}`, scene);
    node.parent = parent;
    return {
      ...{ node, middle, phase: g * 1.7 },
      stones: own.map(([, x, y, z, , size]) => [x, y, z, size] as const),
    };
  }).filter(({ stones }) => stones.length);
  const drift = {
    groups,
    frame(seconds: number) {
      for (const group of groups) {
        const t = (seconds / ROUND_S) * 2 * Math.PI + group.phase,
          [x, y, z] = group.middle;
        group.node.position.set(
          x + SWAY_M * Math.sin(t),
          z + 0.5 * SWAY_M * Math.sin(0.7 * t),
          -(y + SWAY_M * Math.cos(0.8 * t)),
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
