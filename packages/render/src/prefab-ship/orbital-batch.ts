/** Opaque faces with the same authored material can share a submission if
 * they also have the same light receivers, surface treatment and motion.
 * Keep original placement ranges for picking and outlining.
 */
interface Placement {
  object: string;
  role: string;
  piece: string;
  region: string;
  matrix: readonly (readonly number[])[];
}
const receiver = (row: Placement) => row.role + ":" + row.region;

export function orbitalBatchRegions(
  rows: readonly Placement[],
  local: ReadonlyMap<string, unknown>,
  hasSockets: (id: string) => boolean,
) {
  // An emitter can light other placements within its authored receiver group.
  const lit = new Set(rows.filter((r) => hasSockets(r.piece)).map(receiver));
  const regions = new Map<string, string>();
  for (const r of rows) {
    const group = receiver(r);
    // The floor receives light across room boundaries via its small bounds.
    // Keep those chunks, mount pivots and equipment banks independent.
    if (
      lit.has(group) ||
      r.role === "floor" ||
      !(
        r.role === "hull" ||
        r.role === "roof" ||
        (r.role === "equipment" &&
          /^(prop\.|drive\.|module\.|utility\.|marking\.|dorsal\.|access\.)/.test(
            r.piece,
          ))
      )
    ) {
      regions.set(r.object, group);
      continue;
    }
    // Share static unlit sections within 32 m cells, preserving culling on
    // large hulls. Local surfaces have their own PBR texture atlas.
    // Plans start at zero, with the bow and pods extending beyond the grid.
    // Allow four metres of overhang before splitting a starter hull.
    const x = Math.floor((r.matrix[0][3] + 4) / 32),
      y = Math.floor((r.matrix[1][3] + 4) / 32);
    regions.set(r.object, JSON.stringify([r.role, local.has(r.piece), x, y]));
  }
  return regions;
}
