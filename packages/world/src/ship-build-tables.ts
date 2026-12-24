/** Every change that a shipyard made to a ship of a player (#985). Private, and never pruned. */
import { table, t } from "spacetimedb/server";

export const shipBuild = table(
  {
    name: "ship_build",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `<shipId>@<revision of the ship after the change>`. */
    id: t.string().primaryKey(),
    shipId: t.string(),
    /** The design after the change: what this server has checked and built. */
    blueprintSha256: t.string(),
    stationId: t.string(),
    characterId: t.string(),
    operationId: t.string(),
    /** What was done to the ship: JSON of `VesselCommand[]`, with the ids that the pieces got. */
    commands: t.string(),
    /** JSON {own, bought, back}: finished parts of the player and of the shops; parts and
     * ammunition given back. */
    parts: t.string(),
    /** `SHIP_MATERIALS_REVISION` then. What the pieces were made of follows from it and `commands`;
     * no material is named here, so that the table of materials can change. */
    materialsRevision: t.u32(),
    credits: t.u64(),
    createdMicros: t.i64(),
  },
);

/** Exterior-only appearance of a player-modified ship (#1064). Private base table; read by
 * `publishedShipExterior` so views stay O(1) and never parse `documentJson` or leak interiors. */
export const shipExterior = table(
  { name: "ship_exterior", public: false },
  {
    shipId: t.string().primaryKey(),
    publishedExteriorAssetId: t.string(),
    appearanceRevision: t.u64(),
  },
);
