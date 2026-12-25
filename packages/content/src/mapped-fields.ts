/**
 * The asteroid fields that belong to the game's own star systems (#1180): what
 * `operator_apply_system_fields` puts on a live map. Amounts and chances are a proposal, not
 * owner-approved. Every material here is a raw good of the production chains (#1045).
 */
import type { FieldMaterialEntry } from "./asteroid-fields";
import { ACUBENS, HOME_SYSTEM } from "./star-systems";
import type { AsteroidField } from "./system-map";

/** Kilograms in one vein: a small rock keeps a small laser busy for a minute or two. */
const vein = (
  materialId: FieldMaterialEntry["materialId"],
  chancePct: number,
  [small, medium, large]: readonly [number, number, number],
): FieldMaterialEntry => ({
  materialId,
  chancePct,
  richness: { small, medium, large },
});
const FULL = [50, 120, 260] as const;

/**
 * The first field a player meets, 1.2 to 2.6 km south-east of the station: away from its berths, from
 * the gate in the north-east and from the way to the planets in the south-west. x and y count from the
 * middle of the station, wherever it stands.
 */
export const KEYSTONE_FIELD: AsteroidField = {
  id: "keystone-rocks",
  name: "Keystone asteroid field",
  shape: "ring",
  procedural: true,
  ...{ x: 0, y: 0, height: -8, width: 5200, length: 5200, depth: 40 },
  ...{ innerRadius: 1200, outerRadius: 2600 },
  ...{ arcStartRad: -1.5, arcSweepRad: 1.45, edgeFalloff: 0.35 },
  vertices: [],
  density: 60,
  seed: 1180,
  ...{ minRadius: 5, maxRadius: 16, sizeDistribution: "small-heavy" },
  resources: [],
  materials: [
    vein("iron-ore", 80, FULL),
    vein("copper-ore", 40, FULL),
    vein("silica", 35, FULL),
    vein("carbonaceous-rock", 30, FULL),
    vein("water-ice", 25, FULL),
  ],
  finds: [
    {
      ...{ kind: "loot-crate", chancePct: 2, rarity: "common" },
      ...{ minLevel: 1, maxLevel: 3 },
    },
    { kind: "scrap", chancePct: 4, rarity: "common" },
  ],
  ...{ dangerLevel: 5, policeLevel: 60 },
};

export interface MappedFields {
  /** The word an operator types. */
  readonly key: string;
  readonly systemId: string;
  /** Fields that count from the middle of this station. */
  readonly station?: string;
  readonly fields: readonly AsteroidField[];
}
export const MAPPED_FIELDS: readonly MappedFields[] = [
  {
    ...{ key: "home", systemId: HOME_SYSTEM, station: "keystone" },
    fields: [KEYSTONE_FIELD],
  },
  { key: ACUBENS.key, systemId: ACUBENS.id, fields: ACUBENS.map.fields },
];
