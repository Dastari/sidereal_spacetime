import { table, t } from "spacetimedb/server";

const byCharacter = {
  accessor: "by_character",
  algorithm: "btree",
  columns: ["characterId"],
} as const;
/** Private (#471): when a character may use an ability again. Kept through death, leaving and
 * changing ships, so none of them shortens a wait. */
export const abilityWait = table(
  { name: "ability_wait", indexes: [byCharacter] },
  {
    key: t.string().primaryKey(),
    characterId: t.string(),
    ability: t.string(),
    readyMicros: t.u64(),
  },
);
/** Private (#471): the order a player chose for the ability keys, as ids with commas between. */
export const abilityReady = table(
  { name: "ability_ready" },
  {
    characterId: t.string().primaryKey(),
    foot: t.string(),
    helm: t.string(),
    /** Skills without a button that are switched on (#1465), as ids with commas between. */
    choices: t.string().default(""),
  },
);
/** Private (#471): an ability that works now. Whoever sees the body gets this sign and nothing
 * else: no waits, no points. */
export const abilityCue = table(
  {
    name: "ability_cue",
    indexes: [
      byCharacter,
      { accessor: "by_target", algorithm: "btree", columns: ["target"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    characterId: t.string(),
    ability: t.string(),
    /** What it was used on: a placed part of the ship, people, a system, or nothing. */
    target: t.string(),
    startedMicros: t.u64(),
    untilMicros: t.u64(),
  },
);
/** Private (#471): a medkit that works slowly, or one set in advance (`untilMicros` 0). */
export const slowDose = table(
  { name: "slow_dose" },
  {
    characterId: t.string().primaryKey(),
    perSecond: t.f64(),
    untilMicros: t.u64(),
    /** Healed up to here. */
    paidMicros: t.u64(),
  },
);
/** Private (#471): a rigged part, named like its `ship_component_damage` row. `untilMicros` 0: the
 * rig ran out, and the part cannot be rigged again until it is repaired. */
export const juryRig = table(
  { name: "jury_rig" },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    characterId: t.string(),
    untilMicros: t.u64(),
  },
);
/** Private (#471): a part that runs above its limits, named like its `ship_component_damage` row. */
export const pushedPart = table(
  {
    name: "pushed_part",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    objectId: t.string(),
    characterId: t.string(),
    untilMicros: t.u64(),
  },
);
/** Private (#471): the shield side a ship charges first. */
export const shieldFocus = table(
  { name: "shield_focus" },
  {
    shipId: t.string().primaryKey(),
    sector: t.u8(),
    untilMicros: t.u64(),
  },
);
/** Private (#471): main engines that stay out after their heat was dumped. */
export const engineVent = table(
  { name: "engine_vent" },
  { shipId: t.string().primaryKey(), untilMicros: t.u64() },
);
/** Private (#471): a medkit in the air. The spent unit comes back as `itemId` when nobody catches it. */
export const medkitFlight = table(
  { name: "medkit_flight" },
  {
    /** Who threw it. The wait of the skill is longer than any flight. */
    characterId: t.string().primaryKey(),
    targetId: t.string(),
    definitionId: t.string(),
    landsMicros: t.u64(),
    /** Where it lands, on the deck of a ship or station. Empty in space, where it flies to the person. */
    frameId: t.string(),
    deckId: t.string(),
    localX: t.f64(),
    localY: t.f64(),
    /** The item that would lie there and its ground placement; empty when none can be left. */
    itemId: t.string(),
    placementId: t.string(),
  },
);
/** Private (#1465): damage that waits (Numb), one row for each attacker. `untilMicros` is the end of
 * the waiting; after it the rest lands step by step. */
export const numbDamage = table(
  { name: "numb_damage", indexes: [byCharacter] },
  {
    /** The one who was hit and who hit them. */
    key: t.string().primaryKey(),
    characterId: t.string(),
    /** Empty for damage that nobody did. */
    actorId: t.string(),
    causationId: t.string(),
    left: t.f64(),
    untilMicros: t.u64(),
    /** Landed up to here. */
    paidMicros: t.u64(),
  },
);
/** Private (#1465): a tank somebody left in space, with what their suit paid in. */
export const airCache = table(
  {
    name: "air_cache",
    indexes: [
      byCharacter,
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    characterId: t.string(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    oxygenLitres: t.f64(),
    powerJ: t.f64(),
    propellantKg: t.f64(),
    /** Who has used it, as ids with commas between. */
    guests: t.string(),
    startedMicros: t.u64(),
    untilMicros: t.u64(),
  },
);
/** Private (#1465): where a ship jumped, for ten minutes. */
export const shipWake = table(
  {
    name: "ship_wake",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    systemId: t.string(),
    x: t.f64(),
    y: t.f64(),
    /** The way it went, like the heading of a ship. */
    heading: t.f64(),
    hull: t.string(),
    /** Who flew it. Shown to nobody else. */
    characterId: t.string(),
    jumpedMicros: t.u64(),
  },
);
/** Private (#1465): overcharged guns. The lock at the end stays when the pilot leaves. */
export const gunOvercharge = table(
  { name: "gun_overcharge" },
  {
    shipId: t.string().primaryKey(),
    /** glow, fast or locked. */
    phase: t.string(),
    startedMicros: t.u64(),
    untilMicros: t.u64(),
  },
);
/** Private (#1465): a dead ship that somebody woke. Until then every device gets what it asks for. */
export const emergencyPower = table(
  { name: "emergency_power" },
  { shipId: t.string().primaryKey(), untilMicros: t.u64() },
);
/** Private (#1465): what somebody makes out of their bag, on their knees. The goods change hands only
 * at the end. */
export const fieldWork = table(
  { name: "field_work" },
  {
    characterId: t.string().primaryKey(),
    productId: t.string(),
    /** Where they began: a step away ends it, and so does a hit after this one. */
    shipId: t.string(),
    x: t.f64(),
    y: t.f64(),
    hits: t.u64(),
    finishMicros: t.u64(),
  },
);
/** Private (#1465): two ships whose pilots agreed to work together through a skill. */
export const skillPact = table(
  {
    name: "skill_pact",
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_other", algorithm: "btree", columns: ["otherShipId"] },
    ],
  },
  {
    key: t.string().primaryKey(),
    /** The skill. */
    kind: t.string(),
    /** The ship of the one who has the skill, and who flies it. */
    shipId: t.string(),
    characterId: t.string(),
    /** The ship that came along, and who said yes. */
    otherShipId: t.string(),
    otherId: t.string(),
    /** Convoy: why the other ship cannot jump. */
    note: t.string(),
    /** Convoy: the jump has begun. It is good for one. */
    used: t.bool(),
  },
);
/** Private (#1465): something a player set down with a skill. */
export const placedGear = table(
  {
    name: "placed_gear",
    indexes: [
      byCharacter,
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    characterId: t.string(),
    /** The skill it came from. */
    kind: t.string(),
    /** The ship or station it stands in, and the deck there. */
    shipId: t.string(),
    deckId: t.string(),
    localX: t.f64(),
    localY: t.f64(),
    health: t.f64(),
    startedMicros: t.u64(),
    untilMicros: t.u64(),
    /** Rally Point, as ids with commas between: who died and chose to come back here, and who was in
     * a fight with the owner since it stands. */
    chosenBy: t.string(),
    foes: t.string(),
  },
);
