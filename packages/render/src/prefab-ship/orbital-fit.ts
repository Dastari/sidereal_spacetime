import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { basisMatrix } from "./frames";
import type { GlbGeometry } from "./glb-library";
export const headroom = (G.deck.wallTopTexels - G.deck.floorTopTexels) * TEXEL;
export const wallAllowance = G.deck.partitionTexels * TEXEL;

/** Floor machines retain the original connector centre and proportions. Bounds are Y-up glTF.
 * Preserve the same floor anchor and quarter turns on every grid size. */
export function machineFit(
  bounds: GlbGeometry["bounds"],
  cells: readonly [number, number],
  height: number,
) {
  const [x, y, z, a, b, c] = bounds;
  const width = 2 * Math.max(Math.abs(x), Math.abs(a)),
    depth = 2 * Math.max(Math.abs(z), Math.abs(c));
  const scale = Math.min(
    1,
    (cells[0] - wallAllowance) / width,
    (cells[1] - wallAllowance) / depth,
    Math.min(height, headroom) / (b - y),
  );
  if (!Number.isFinite(scale) || scale <= 0 || b <= y || !width || !depth)
    throw Error("Invalid machinery socket");
  return basisMatrix(
    [scale, 0, 0],
    [0, scale, 0],
    [0, 0, scale],
    [0, -y * scale, 0],
  );
}
