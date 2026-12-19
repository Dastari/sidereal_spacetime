import { G, TEXEL } from "@sidereal/content/construction-grammar";
import { basisMatrix } from "./frames";
import type { GlbGeometry } from "./glb-library";
export const headroom = (G.deck.wallTopTexels - G.deck.floorTopTexels) * TEXEL;
export const wallAllowance = G.deck.partitionTexels * TEXEL;

// Orbital's end boards share planes with the corner posts and the return of
// the dark bumper. Recess only the ceramic faces, keeping socket bounds fixed.
const bedEnds = new Map<string, [number, number]>([
  ["module.crew-bunk.sm", [-0.868646, 0.873]],
  ["prop.props_quarters.bunk_bed", [-0.994838, 1.07]],
  ["prop.props_quarters.bed_single", [-1, 1]],
]);
export function fitBedEnds(piece: string, positions: number[]) {
  const ends = bedEnds.get(piece);
  if (!ends) return positions;
  // The original two-metre frame has a 242 mm deep footboard.
  const inner = ends[1] - (ends[1] - ends[0]) * (0.242 / 2);
  return positions.map((v, i) => {
    if (i % 3 !== 0) return v;
    if (Math.abs(v - ends[0]) < 1e-5 || Math.abs(v - inner) < 1e-5)
      return v + 0.003;
    if (Math.abs(v - ends[1]) < 1e-5) return v - 0.003;
    return v;
  });
}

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
