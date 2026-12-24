import { table, t } from "spacetimedb/server";

/** The last hits on a person (`sim/first-shot`). Private. A row lives for two seconds after the
 * last hit, so the table only holds who is under fire now. */
export const characterStruck = table(
  {
    name: "character_struck",
    indexes: [
      { accessor: "by_expiry", algorithm: "btree", columns: ["expiresMicros"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    hitMicros: t.u64(),
    sides: t.u32(),
    space: t.bool(),
    openedMicros: t.u64(),
    floorHealth: t.f64(),
    expiresMicros: t.u64(),
  },
);
/** For the person hit: the sides, and nothing of who, how far or by which rule. */
export const ownStruckProjection = t.row("StruckSides", {
  characterId: t.string().primaryKey(),
  hitMicros: t.u64(),
  sides: t.u32(),
  space: t.bool(),
});
