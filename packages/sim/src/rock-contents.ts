/**
 * What a rock of a field holds. How often there is which ore stands in the field, and that is public. What
 * one rock holds follows from a secret of the server: three keys that say nothing about each other, for
 * the ore that comes up to the skin, for all other ores and their amounts, and for what is hidden inside.
 */
import type {
  FieldRockFind,
  FieldRockSizeBucket,
  FieldRockVein,
} from "@sidereal/content/asteroid-fields";
import type { AsteroidField } from "@sidereal/content/system-map";

export interface RockKeys {
  readonly skin: Uint32Array;
  readonly ore: Uint32Array;
  readonly find: Uint32Array;
}
type Draw = () => number;

/** The first 16 of these bytes as four words. */
export const keyOf = (bytes: Uint8Array) =>
  Uint32Array.from(
    { length: 4 },
    (_, i) =>
      (bytes[4 * i]! |
        (bytes[4 * i + 1]! << 8) |
        (bytes[4 * i + 2]! << 16) |
        (bytes[4 * i + 3]! << 24)) >>>
      0,
  );
/** Numbers from 0 to 1, one after the other, from all 128 bits of the key (sfc32). */
export function drawsFrom(key: Uint32Array): Draw {
  let [a, b, c, d] = key as unknown as [number, number, number, number];
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (((c << 21) | (c >>> 11)) + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

/** The ores of a rock, with the one that comes up to its skin first. */
export function veinsOf(
  { materials = [] }: Pick<AsteroidField, "materials">,
  bucket: FieldRockSizeBucket,
  { skin, ore }: Pick<RockKeys, "skin" | "ore">,
): FieldRockVein[] {
  const first = drawsFrom(skin),
    rest = drawsFrom(ore);
  // In an order of its own, so that the first ore does not tell which others are missing.
  const order = [...materials]
    .sort((a, b) => a.materialId.localeCompare(b.materialId))
    .map((entry) => ({ entry, at: first() }))
    .sort((a, b) => a.at - b.at);
  const veins: FieldRockVein[] = [];
  for (const { entry } of order) {
    const { [bucket]: base } = entry.richness,
      drawn = (veins.length ? rest() : first()) * 100;
    if (base <= 0 || drawn >= entry.chancePct) continue;
    veins.push({
      index: veins.length,
      materialId: entry.materialId,
      // 15 % more or less.
      totalUnits: Math.max(1, Math.round(base * (0.85 + rest() * 0.3))),
    });
  }
  return veins;
}

/** What lies hidden in it, if anything. */
export function findOf(
  { finds = [] }: Pick<AsteroidField, "finds">,
  key: Uint32Array,
): FieldRockFind | undefined {
  const draw = drawsFrom(key);
  for (const entry of [...finds].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.rarity.localeCompare(b.rarity),
  )) {
    if (draw() * 100 >= entry.chancePct) continue;
    const least = entry.minLevel ?? 1,
      most = Math.max(least, entry.maxLevel ?? least);
    return {
      ...{ kind: entry.kind, rarity: entry.rarity },
      level: least + Math.floor(draw() * (most - least + 1)),
    };
  }
  return undefined;
}
