import type { ShipSizeClass } from "@sidereal/content/ship-components";
import { unionTiles } from "@sidereal/content/construction-grammar";
import {
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

import { prefabComponentDefinition } from "./prefab-deck-objects";
import { shieldStrength, type ShieldStrength } from "./shield-endurance";

type Loop = readonly (readonly [number, number])[];
const known = new WeakMap<ShipPrefabDocumentV1, number>();
const measure = (loop: Loop) => {
  let twice = 0,
    round = 0;
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length]!;
    twice += a[0] * b[1] - b[0] * a[1];
    round += Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  return { area: Math.abs(twice / 2), round };
};

/** The outside of a ship that its shields have to cover (m²): roof, underside and sides of the hull
 * with its pods and wings, as one body as high as the highest of them. */
export function shipOuterAreaM2(doc: ShipPrefabDocumentV1): number {
  let total = known.get(doc);
  if (total !== undefined) return total;
  if (!doc.volumes.length) return 0;
  const heights = doc.volumes.map((v) => volumeGeometry(v).z),
    // A floor above another one covers the same ground, and the same tile twice is drawn once.
    tiles = new Map(
      doc.volumes.flatMap((v) => v.tiles.map((t) => [JSON.stringify(t), t])),
    ),
    hull = unionTiles([...tiles.values()]),
    high =
      (Math.max(...heights.map(([, top]) => top)) -
        Math.min(...heights.map(([bottom]) => bottom))) /
      16;
  total = 0;
  for (const { area, round } of hull.outers.map(measure))
    total += 2 * area + round * high;
  for (const { area } of hull.holes.map(measure)) total -= 2 * area;
  total = Math.round(total * 100) / 100;
  known.set(doc, total);
  return total;
}

export interface PlannedShield {
  areaM2: number;
  /** Nothing without a generator, or without an emitter that brings its field outside. */
  now: ShieldStrength;
  /** With one more generator, as large as the largest it has or as suits the hull. */
  more: ShieldStrength & { sizeClass: ShipSizeClass; needsEmitter: boolean };
}
/** The shields of a plan with full power and nothing broken. */
export function plannedShield(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
): PlannedShield {
  const parts = doc.mounts.flatMap(({ component }) => {
      const part = component.startsWith("shield-")
        ? prefabComponentDefinition(component, catalogRevision)
        : undefined;
      return part?.shield
        ? [{ sizeClass: part.sizeClass, ...part.shield }]
        : [];
    }),
    emitter = parts.some((p) => p.role === "emitter"),
    generators = parts.filter((p) => p.role === "generator"),
    areaM2 = shipOuterAreaM2(doc),
    sizeClass =
      (["LG", "MD", "SM"] as const).find((size) =>
        generators.some((g) => g.sizeClass === size),
      ) ??
      (doc.sizeClass === "M"
        ? "MD"
        : /^X?S$/.test(doc.sizeClass)
          ? "SM"
          : "LG"),
    another = prefabComponentDefinition(
      `shield-generator.${sizeClass.toLowerCase()}`,
      catalogRevision,
    )?.shield;
  return {
    areaM2,
    now: shieldStrength(emitter ? generators : [], areaM2),
    more: {
      ...{ sizeClass, needsEmitter: !emitter },
      ...shieldStrength(
        another ? [...generators, { sizeClass, ...another }] : generators,
        areaM2,
      ),
    },
  };
}
