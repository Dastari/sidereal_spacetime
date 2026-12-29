/**
 * Pure Babylon-free scenery drawing helper for station exteriors and worker builds.
 */
import type { StationFurnish } from "@sidereal/content/station-furnish";
import type { StationSink } from "./geometry-core";
import type { StationPieceSet } from "./pieces";

/** How much of the light of day is left on old steel. */
export const WORN_LIGHT = 0.5;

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
