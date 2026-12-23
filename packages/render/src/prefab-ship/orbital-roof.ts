import type { DecalPlacement } from "@sidereal/sim/ship-dresser";
import {
  fullCells,
  placedTilePolygon,
  placedTileSize,
  hash01,
} from "@sidereal/content/construction-grammar";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type {
  AuthoredTemplateInstance,
  AuthoredTemplatePlan,
} from "@sidereal/sim/authored-template-plan";

const panels = [
  "ridge",
  "ramp",
  "clamp",
  "rail",
  "armor",
  "grille",
  "hatch",
] as const;
const key = (x: number, y: number) => `${x},${y}`;

// Shape, spacing and finishes are independent of view distance. Raider
// repairs break symmetry, while the other yards use paired service bays.
const yards = {
  federation: { bay: 4, rail: 4, hatch: 0.09, grille: 0.19 },
  riftjack: { bay: 3, rail: 4, hatch: 0.08, grille: 0.1 },
  industrial: { bay: 3, rail: 3, hatch: 0.17, grille: 0.34 },
  aurelian: { bay: 5, rail: 5, hatch: 0.05, grille: 0.08 },
  crystalline: { bay: 2, rail: 3, hatch: 0.1, grille: 0.12 },
  security: { bay: 4, rail: 4, hatch: 0.09, grille: 0.19 },
  covert: { bay: 3, rail: 5, hatch: 0.05, grille: 0.24 },
};

/** Replace only complete, flat roof cells on an exposed deck. The plan
 * already excludes skylights and puts a separate floor plate under mounts.
 * Never stretch a panel across an opening or a clipped boundary fragment. */
export function applyOrbitalRoof(
  doc: ShipPrefabDocumentV1,
  plan: AuthoredTemplatePlan,
  pieces: ReadonlyMap<string, unknown>,
  covered = false,
  decals: readonly DecalPlacement[] = [],
) {
  if (doc.authoredGameplay || !panels.every((p) => pieces.has("dorsal." + p)))
    return;
  const yard = yards[doc.theme];
  // Preserve flat ink beds for the registry and insignia. Raised pieces
  // must not obscure the existing skin underneath a decal.
  const ink = decals.filter((d) => d.normal[2] === 1);
  const topDeck = Math.max(...doc.decks.map((deck) => deck.index));
  const available = new Map(
    plan.instances
      .filter(
        (row) =>
          row.role === "roof" &&
          row.piece.startsWith("roof.") &&
          !row.verticalProfile,
      )
      .map((row) => [row.object, row]),
  );
  const additions: AuthoredTemplateInstance[] = [];
  const replaced = new Set<AuthoredTemplateInstance>();
  for (const volume of doc.volumes) {
    const wing = volume.kind === "plate";
    const free = new Map<string, AuthoredTemplateInstance>();
    const cells: { x: number; y: number }[] = [];
    let minY = Infinity,
      maxY = -Infinity;
    volume.tiles.forEach((t, i) => {
      minY = Math.min(minY, t.y);
      maxY = Math.max(maxY, t.y + placedTileSize(t)[1] - 1);
      if (t.bow) return;
      // The template compiler already clips each rotated arc to individual
      // plan cells. Preserve partial edges and any overlap fragments exactly.
      const sites =
        t.shape === "square"
          ? [[t.x, t.y]]
          : fullCells({ outer: placedTilePolygon(t), holes: [] });
      for (const [x, y] of sites) {
        const cell = key(x, y);
        const row = available.get(`${volume.id}:tile${i}:${cell}:roof`);
        if (!row) continue;
        if (
          ink.some(
            ({ corners: [a, , b] }) =>
              Math.abs(a[2] - row.matrix[2][3]) < 0.2 &&
              a[0] < x + 1 &&
              b[0] > x &&
              a[1] < y + 1 &&
              b[1] > y,
          )
        ) {
          if (t.shape === "square") row.piece = "roof.square.plate";
          continue;
        }
        if (covered || volume.deck < topDeck) {
          // Upper floors sit directly on the lower roof. Suppress raised utilities.
          if (/\.(box|fan|vent|hatch)$/.test(row.piece))
            row.piece = "roof.square.light";
          continue;
        }
        if (!free.has(cell)) cells.push({ x, y });
        free.set(cell, row);
      }
    });
    if (!free.size) continue;
    cells.sort((a, b) => a.y - b.y || a.x - b.x);
    const place = (
      kind: (typeof panels)[number] | "radiator" | "salvage" | "blower",
      x: number,
      y: number,
      w: number,
      h: number,
      reverse = false,
    ) => {
      const row = free.get(key(x, y))!;
      for (let i = x; i < x + w; i++)
        for (let j = y; j < y + h; j++) {
          const cell = key(i, j);
          replaced.add(free.get(cell)!);
          free.delete(cell);
        }
      additions.push({
        object: `${volume.id}:dorsal:${key(x, y)}`,
        piece: "dorsal." + kind,
        region: volume.id + ":dorsal",
        role: "roof",
        view: row.view,
        matrix: [
          [reverse ? -w : w, 0, 0, reverse ? x + w : x],
          [0, reverse ? -h : h, 0, reverse ? y + h : y],
          [0, 0, 1, row.matrix[2][3]],
          [0, 0, 0, 1],
        ],
      });
    };
    // Armoured service trunks key off the hull grid, never the order of the
    // roster or the availability of neighbouring sockets. Engines keep clear.
    const salvage =
      doc.theme === "riftjack" &&
      pieces.has("dorsal.salvage") &&
      pieces.has("dorsal.blower");
    // Find unbroken longitudinal runs, keeping the ship centreline even
    // when the free cells are asymmetric around a fitting.
    const run = (
      y: number,
      depth: number,
      minimum: number,
      build: (x: number, length: number) => void,
    ) => {
      const clear = (x: number) => {
        for (let j = y; j < y + depth; j++)
          if (!free.has(key(x, j))) return false;
        return true;
      };
      for (const t of cells) {
        if (t.y !== y || !clear(t.x) || clear(t.x - 1)) continue;
        let end = t.x + 1;
        while (clear(end)) end++;
        if (end - t.x >= minimum) build(t.x, end - t.x);
      }
    };
    const beam = maxY - minY + 1;
    if (wing) {
      // Each independent row ends at the first clipped tile, roof mount or
      // skylight. Face paired wings the same way along the swept leading edge.
      const middle = (minY + maxY) / 2;
      for (const y of new Set(cells.map((c) => c.y))) {
        run(y, 1, 1, (x, length) => {
          const outer = y === minY || y === maxY;
          if (volume.height === "wing" && length >= 3) {
            place("ramp", x + length - 1, y, 1, 1, true);
            length--;
          }
          while (length) {
            const span = Math.min(3, length);
            place(
              span === 1 || volume.height === "plate"
                ? "armor"
                : salvage
                  ? "blower"
                  : outer && pieces.has("dorsal.radiator")
                    ? "radiator"
                    : "ridge",
              x,
              y,
              span,
              1,
              y > middle,
            );
            x += span;
            length -= span;
          }
        });
      }
      continue;
    }
    const depth = beam % 2 ? (beam >= 9 ? 3 : 1) : 2;
    const spine = minY + (beam - depth) / 2;
    if (beam >= 3)
      run(spine, depth, 3, (x, length) => {
        const taper = length >= 8 ? 2 : 1;
        place("ramp", x, spine, taper, depth);
        place("ramp", x + length - taper, spine, taper, depth, true);
        const middle = length - 2 * taper;
        const ridge = (start: number, width: number) => {
          while (width > 0) {
            const span = Math.ceil(width / Math.ceil(width / 4));
            place("ridge", start, spine, span, depth);
            start += span;
            width -= span;
          }
        };
        if (middle < 6) ridge(x + taper, middle);
        else {
          const flank = Math.floor((middle - 1) / 2);
          ridge(x + taper, flank);
          place("clamp", x + taper + flank, spine, middle - 2 * flank, depth);
          ridge(x + length - taper - flank, flank);
        }
      });
    for (const y of [minY, maxY])
      run(y, 1, 2, (x, length) => {
        const start = x;
        while (length > 0) {
          const span = Math.ceil(length / Math.ceil(length / yard.rail));
          const aft = x === start;
          const exchanger =
            pieces.has("dorsal.radiator") &&
            span > 1 &&
            (doc.theme === "industrial" || doc.theme === "crystalline");
          place(
            salvage && aft
              ? "salvage"
              : salvage && length === span
                ? "blower"
                : exchanger && (aft || length === span)
                  ? "radiator"
                  : "rail",
            x,
            y,
            span,
            1,
            y === maxY,
          );
          x += span;
          length -= span;
        }
      });
    // Manufacture wider armor bays where possible. Mirror the finish on
    // corresponding port/starboard stations, with more salvage paint on raiders.
    for (const { x, y } of cells) {
      if (!free.has(key(x, y))) continue;
      let width = 1;
      while (width < yard.bay && free.has(key(x + width, y))) width++;
      let height = 2;
      for (let i = x; i < x + width; i++)
        if (!free.has(key(i, y + 1))) height = 1;
      const field = hash01(
        doc.id,
        "dorsal",
        x,
        Math.min(y - minY, maxY - y - height + 1),
      );
      const finish =
        field < yard.hatch
          ? "hatch"
          : field < yard.hatch + yard.grille
            ? "grille"
            : "armor";
      const override =
        salvage && width >= 2 && hash01(doc.id, "refit", x, y) < 0.19
          ? hash01(doc.id, "exposed", x, y) < 0.42
            ? "salvage"
            : "blower"
          : finish;
      place(override, x, y, width, height, y >= spine);
    }
  }
  if (additions.length)
    plan.instances = plan.instances
      .filter((row) => !replaced.has(row))
      .concat(additions);
}
