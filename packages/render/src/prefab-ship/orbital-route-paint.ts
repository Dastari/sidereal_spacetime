import type { ServicePipeChannel } from "@sidereal/sim/ship-draft-ops";
import type { AuthoredRange } from "./wayfarer-authored-study";

// Linear albedo. Preserve dark clips and bare metal returns. Assign the two
// insulation shades per placement so different channels can share one batch.
const jackets = new Map<ServicePipeChannel, readonly [number, number, number]>([
  ["power", [0.93, 0.026, 0.036]],
  ["data", [0.015, 0.23, 1]],
  ["oxygen", [1, 0.56, 0.016]],
  ["coolant", [0.058, 0.87, 0.78]],
  ["fuel", [0.75, 0.082, 0.91]],
]);
export function routePaint(
  ranges: readonly AuthoredRange[],
  indices: ArrayLike<number>,
  count: number,
) {
  if (!ranges.length) return;
  let colours: Float32Array | undefined;
  for (const r of ranges) {
    if (
      !r.piece.startsWith("utility.") ||
      !["accent", "blue", "yellow"].includes(r.material)
    )
      return;
    const channel = r.object.split(":")[2];
    const dye = jackets.get(channel as ServicePipeChannel);
    if (!dye) return;
    colours ??= new Float32Array(4 * count);
    const shade =
      r.material === "blue" ? 0.38 : r.material === "yellow" ? 0.73 : 1;
    for (let i = r.indexStart; i < r.indexStart + r.indexCount; i++) {
      const v = indices[i] * 4;
      colours[v] = dye[0] * shade;
      colours[v + 1] = dye[1] * shade;
      colours[v + 2] = dye[2] * shade;
      colours[v + 3] = 1;
    }
  }
  return colours;
}
