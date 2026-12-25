/** Opaque faces with the same authored material can share a submission if
 * they also have the same light receivers, surface treatment and motion.
 * Keep original placement ranges for picking and outlining.
 */
interface Placement {
  object: string;
  role: string;
  piece: string;
  region: string;
  view?: string;
  matrix: readonly (readonly number[])[];
}
const receiver = (row: Placement) => row.role + ":" + row.region;

export function orbitalBatchRegions(
  rows: readonly Placement[],
  local: ReadonlyMap<string, unknown>,
  hasSockets: (id: string) => boolean,
  hasRotor?: (id: string) => boolean,
) {
  // An emitter can light other placements within its authored receiver group.
  const lit = new Set(rows.filter((r) => hasSockets(r.piece)).map(receiver));
  const hasDeck = rows.some((r) => r.view === "deck");
  // Spinning reactor rotors attach local `reactor-bounce` point lights bounded
  // by mesh AABB overlap (`withinLocalRange`); keep 32 m cell splits only on
  // cells containing a rotor reactor so non-reactor areas coalesce ship-wide.
  const reactorCells = new Set<string>();
  if (hasDeck && hasRotor) {
    for (const r of rows) {
      if (r.role !== "equipment" || !hasRotor(r.piece)) continue;
      const px = r.matrix[0][3],
        py = r.matrix[1][3];
      for (
        let rx = Math.floor((px - 4 + 4) / 32);
        rx <= Math.floor((px + 4 + 4) / 32);
        rx++
      ) {
        for (
          let ry = Math.floor((py - 4 + 4) / 32);
          ry <= Math.floor((py + 4 + 4) / 32);
          ry++
        ) {
          reactorCells.add(`${rx},${ry}`);
        }
      }
    }
  }
  const hasBounce = reactorCells.size > 0;
  const regions = new Map<string, string>();
  for (const r of rows) {
    const group = receiver(r);
    // Keep rotor-bearing reactors per-object so each keeps its own bounce light
    // and rotor pivot; non-rotor reactors coalesce with deck equipment.
    if (r.piece.startsWith("reactor.") && hasRotor?.(r.piece)) {
      regions.set(r.object, group);
      continue;
    }
    // The floor receives light across room boundaries via its small bounds.
    // Keep those chunks, mount pivots and equipment banks independent.
    if (
      lit.has(group) ||
      r.role === "floor" ||
      !(
        r.role === "hull" ||
        r.role === "roof" ||
        (r.role === "equipment" &&
          /^(prop\.|drive\.|module\.|reactor\.|utility\.|marking\.|dorsal\.|access\.)/.test(
            r.piece,
          ))
      )
    ) {
      regions.set(r.object, group);
      continue;
    }
    // Unlit exterior equipment on flight banks shares the ship's global light
    // set; on deck banks without local reactor bounce lights, equipment also
    // shares one global light set tagged `"away"` for deck-solid coalescing.
    if (r.role === "equipment" && (!hasDeck || !hasBounce)) {
      regions.set(
        r.object,
        hasDeck
          ? JSON.stringify([r.role, local.has(r.piece), "away"])
          : JSON.stringify([r.role, local.has(r.piece)]),
      );
      continue;
    }
    // Share static unlit sections within 32 m cells, preserving culling on
    // large hulls, `CabinBounce` cell material order, and exact `reactor-bounce`
    // overlap on reactor cells. Tag non-reactor deck cells `"away"` so uncoated
    // `solid` meshes coalesce while coated `orbital-paint` keeps cell parity.
    // Plans start at zero, with the bow and pods extending beyond the grid.
    // Allow four metres of overhang before splitting a starter hull.
    const x = Math.floor((r.matrix[0][3] + 4) / 32),
      y = Math.floor((r.matrix[1][3] + 4) / 32);
    if (r.role === "equipment" && hasDeck && !reactorCells.has(`${x},${y}`)) {
      regions.set(
        r.object,
        JSON.stringify([r.role, local.has(r.piece), "away", x, y]),
      );
      continue;
    }
    regions.set(r.object, JSON.stringify([r.role, local.has(r.piece), x, y]));
  }
  return regions;
}
