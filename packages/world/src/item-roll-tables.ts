/**
 * Rolled items (wiki `Design/Features/Proposed/RPG Item Rolls and Uniques`). All private and beside
 * `inventory_item`, which keeps its shape. An item without a roll is "Standard issue": the figures
 * of its model, and no level needed.
 */
import { table, t } from "spacetimedb/server";

export const itemRoll = table(
  { name: "item_roll" },
  {
    itemId: t.string().primaryKey(),
    definitionId: t.string(),
    quality: t.string(),
    itemLevel: t.u32(),
    /** Points of each stat, never finished figures: `ITEM_STATS` says what they buy. */
    statsJson: t.string(),
    makerId: t.string(),
    /** The maker's name on the day it was made. */
    makerName: t.string(),
    /** "found", "crafted", "shop" or "test": which quality odds the seed was read with. */
    source: t.string(),
    /** A shop or an operator named the quality; the seed decided the rest. */
    qualityChosen: t.bool(),
    ruleRevision: t.u32(),
    seed: t.string(),
    rolledMicros: t.u64(),
    /** Looks of a military gun (`content/gun-looks.ts`): mark 1 to 4, 0 for none stored. */
    mark: t.u8().default(0),
    /** Faction whose colours it wears; empty for its own. */
    skin: t.string().default(""),
    /** The silencer it wears (`content/silencers.ts`): the id of that item, which has no row of its own
     * meanwhile. Empty for none. */
    silencerId: t.string().default(""),
    /** Pin source of the fitted silencer, kept so fitting never erases `"crafted"` (#1045). */
    silencerSource: t.string().default(""),
    /** Custom Order (#1465): the stats its maker asked for, `armour,stun`, most wanted first. */
    ordered: t.string().default(""),
  },
);

/** One row for each item an event made. It stays when the item is gone, so the event cannot make it
 * again. */
export const itemOrigin = table(
  { name: "item_origin" },
  {
    /** The event and the number of the item within it. */
    eventKey: t.string().primaryKey(),
    itemId: t.string(),
    source: t.string(),
    characterId: t.string(),
    createdMicros: t.u64(),
  },
);

/** One row for each Unique that a character got. It stays when the item is gone: a Unique comes once. */
export const uniqueGrant = table(
  { name: "unique_grant" },
  {
    /** `<characterId>|<definitionId>` */
    id: t.string().primaryKey(),
    itemId: t.string(),
    grantedMicros: t.u64(),
  },
);

/** One row: the current link of the private hash chain that seeds come from. */
export const itemRollChain = table(
  { name: "item_roll_chain" },
  { id: t.u8().primaryKey(), link: t.string() },
);
