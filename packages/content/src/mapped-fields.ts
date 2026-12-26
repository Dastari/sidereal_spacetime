/**
 * The asteroid fields that belong to the game's own star systems (#1180): what
 * `operator_apply_system_fields` puts on a live map. Amounts and chances are a proposal, not
 * owner-approved. Every material here is a raw good of the production chains (#1045).
 */
import type { FieldMaterialEntry } from "./asteroid-fields";
import { ACUBENS, HOME_SYSTEM } from "./star-systems";
import type { AsteroidField } from "./system-map";
import { isGoodOpen } from "./technology";
import type { MapZone } from "./zones";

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
/** For ship parts of technology 4 and 5: only in the two dangerous fields far out, 24 km and more, and
 * only once those are open (`technology.ts`). Then the fields have to be put on the map once more. */
const titanium = (chancePct: number) =>
  isGoodOpen("titanium-ore")
    ? [vein("titanium-ore", chancePct, [40, 90, 200])]
    : [];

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

/**
 * Ice rocks four to five kilometres north-west of the station. A few of them hold the raw crystals of
 * quantum fuel, about 0.2 kg to 100 kg of ice (#1045): enough for the first jumps out to Acubens, where
 * there is twenty times as much (#1250).
 */
export const KEYSTONE_ICE_FIELD: AsteroidField = {
  id: "keystone-ice",
  name: "Keystone ice field",
  shape: "ring",
  procedural: true,
  ...{ x: 0, y: 0, height: -8, width: 10400, length: 10400, depth: 40 },
  ...{ innerRadius: 4000, outerRadius: 5200 },
  ...{ arcStartRad: 1.9, arcSweepRad: 0.95, edgeFalloff: 0.35 },
  vertices: [],
  density: 60,
  seed: 1250,
  ...{ minRadius: 5, maxRadius: 16, sizeDistribution: "small-heavy" },
  resources: [],
  materials: [vein("water-ice", 90, FULL), vein("phase-quartz", 8, [2, 3, 5])],
  finds: [{ kind: "scrap", chancePct: 3, rarity: "common" }],
  ...{ dangerLevel: 15, policeLevel: 40 },
};

/**
 * Four massive asteroids eight kilometres south of the station, to be carved instead of broken: away from
 * the lane to the gate, from the two fields above and from the ways to the planets, and further out than
 * the ice. About 3 t in a rock of 100 m, because the amount of ore sets the pace of
 * carving. The crystals are the core; there are as few of them to the ice as in the ice field.
 */
export const KEYSTONE_DEEP_FIELD: AsteroidField = {
  id: "keystone-deep",
  name: "Keystone deep field",
  shape: "disc",
  procedural: true,
  ...{ x: -2100, y: -7700, height: 0, width: 1400, length: 1400, depth: 1 },
  ...{ outerRadius: 700, edgeFalloff: 0.2 },
  vertices: [],
  density: 3.2,
  // Where Keystone stands: rocks of 44, 63, 77 and 111 m, and each is in sight of the next. Three to
  // five elsewhere.
  seed: 200119,
  ...{ minRadius: 40, maxRadius: 120, sizeDistribution: "uniform" },
  resources: [],
  materials: [
    vein("iron-ore", 100, [500, 1000, 1400]),
    vein("water-ice", 100, [1000, 2000, 2800]),
    vein("phase-quartz", 100, [3, 5, 7]),
  ],
  finds: [],
  ...{ dangerLevel: 20, policeLevel: 30 },
};

/**
 * From the middle of Keystone: 24 km south-west, 2 km beside the straight way to Bise, Fastnet and the
 * depot. Who flies there goes through the outer fog; the rocks begin some 600 m beside it, and
 * the other side is free. Far from the gate and its ways, from the ice and from the deep field.
 */
const DARK = { x: -16_200, y: -17_800 };
/**
 * A field one flies through slowly: as many rocks as a field may have, up to 30 m, in thick fog with
 * lightning. Worth the way because nickel and uranium are in no other field; nobody watches over it.
 * Amounts and place are a proposal.
 */
export const DARK_FIELD: AsteroidField = {
  id: "dark-field-rocks",
  name: "Dark field",
  shape: "ellipse",
  procedural: true,
  ...DARK,
  ...{ height: -8, width: 3400, length: 2800, depth: 44, rotationRad: 0.4 },
  vertices: [],
  density: 100,
  edgeFalloff: 0.3,
  seed: 2612,
  ...{ minRadius: 6, maxRadius: 30, sizeDistribution: "uniform" },
  resources: [],
  materials: [
    vein("iron-ore", 60, [80, 180, 380]),
    vein("nickel-ore", 45, [80, 180, 380]),
    vein("uraninite", 25, [20, 50, 110]),
    ...titanium(25),
    vein("water-ice", 40, [80, 180, 380]),
  ],
  finds: [
    {
      ...{ kind: "loot-crate", chancePct: 4, rarity: "uncommon" },
      ...{ minLevel: 3, maxLevel: 8 },
    },
    { kind: "wreck", chancePct: 1, rarity: "uncommon" },
    { kind: "scrap", chancePct: 6, rarity: "common" },
  ],
  ...{ dangerLevel: 70, policeLevel: 0 },
};
/** The fog reaches further out than the rocks: it is thick when the first of them comes out of it. */
export const DARK_FIELD_AREA: MapZone = {
  id: "dark-field",
  name: "Dark field",
  color: "#3f8f62",
  shape: "ellipsoid",
  ...DARK,
  ...{ height: 0, width: 5400, length: 4800, depth: 4000 },
  vertices: [],
  feather: 900,
  priority: 10,
  backgroundId: "green-storm",
  ambience: { look: "dark-field" },
};

/** From the middle of Keystone: 27 km south, far from the gate, the lanes and the other fields. */
const STORM = { x: 9_000, y: -26_000 };
/**
 * Rocks in a plasma storm. It wears shields down all the time, in its heart faster than most ships
 * recharge, so one comes for a short while and takes the best: more uranium than anywhere else, and
 * wrecks of those who stayed too long. No fuel crystals: where those are is decided (#1250). Amounts and
 * place are a proposal.
 */
export const PLASMA_FIELD: AsteroidField = {
  id: "plasma-storm-rocks",
  name: "Rocks in the plasma storm",
  shape: "ellipse",
  procedural: true,
  ...STORM,
  ...{ height: -8, width: 3600, length: 3000, depth: 44, rotationRad: -0.3 },
  vertices: [],
  density: 60,
  edgeFalloff: 0.3,
  seed: 2707,
  ...{ minRadius: 6, maxRadius: 24, sizeDistribution: "uniform" },
  resources: [],
  materials: [
    vein("uraninite", 45, [40, 90, 200]),
    vein("nickel-ore", 45, [80, 180, 380]),
    ...titanium(25),
  ],
  finds: [
    {
      ...{ kind: "loot-crate", chancePct: 6, rarity: "uncommon" },
      ...{ minLevel: 5, maxLevel: 10 },
    },
    { kind: "wreck", chancePct: 3, rarity: "uncommon" },
    { kind: "scrap", chancePct: 8, rarity: "common" },
  ],
  ...{ dangerLevel: 85, policeLevel: 0 },
};
export const PLASMA_FIELD_AREA: MapZone = {
  id: "plasma-storm",
  name: "Plasma storm",
  color: "#b13fa8",
  shape: "ellipsoid",
  ...STORM,
  ...{ height: 0, width: 6000, length: 5400, depth: 4000 },
  vertices: [],
  feather: 900,
  priority: 10,
  backgroundId: "plasma-storm",
  ambience: { look: "plasma-storm" },
};

export interface MappedFields {
  /** The word an operator types. */
  readonly key: string;
  readonly systemId: string;
  /** Fields that count from the middle of this station. */
  readonly station?: string;
  readonly fields: readonly AsteroidField[];
  /** Areas that belong to them, placed and taken away together with them. */
  readonly zones?: readonly MapZone[];
}
export const MAPPED_FIELDS: readonly MappedFields[] = [
  {
    ...{ key: "home", systemId: HOME_SYSTEM, station: "keystone" },
    fields: [KEYSTONE_FIELD, KEYSTONE_ICE_FIELD, KEYSTONE_DEEP_FIELD],
  },
  { key: ACUBENS.key, systemId: ACUBENS.id, fields: ACUBENS.map.fields },
  // Only when an operator asks for it by its word.
  {
    ...{ key: "dark-field", systemId: HOME_SYSTEM, station: "keystone" },
    ...{ fields: [DARK_FIELD], zones: [DARK_FIELD_AREA] },
  },
  {
    ...{ key: "plasma-storm", systemId: HOME_SYSTEM, station: "keystone" },
    ...{ fields: [PLASMA_FIELD], zones: [PLASMA_FIELD_AREA] },
  },
];
