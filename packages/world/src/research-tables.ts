/** Research (#465). Both tables are private; a player sees their own through `own_research`. */
import { table, t } from "spacetimedb/server";

/** A blueprint that a character knows for good. */
export const characterBlueprint = table(
  {
    name: "character_blueprint",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    /** `<characterId>|<blueprintId>` */
    id: t.string().primaryKey(),
    characterId: t.string(),
    blueprintId: t.string(),
    learnedMicros: t.i64(),
  },
);
/** The one thing the desk does for a character now. It waits there until they collect it. */
export const researchJob = table(
  { name: "research_job", public: false },
  {
    characterId: t.string().primaryKey(),
    id: t.string(),
    /** study | make */
    kind: t.string(),
    /** The blueprint to learn, or the definition of the piece to make. */
    targetId: t.string(),
    /** Item level of the piece, from its maker on the day the work began. */
    level: t.u32(),
    startedMicros: t.i64(),
    readyMicros: t.i64(),
    /** Custom Order (#1465): the stats to put in, `armour,stun`, most wanted first. */
    ordered: t.string().default(""),
  },
);
export const ownResearchProjection = t.row("OwnResearchRow", {
  characterId: t.string().primaryKey(),
  blueprints: t.array(t.string()),
  /** Empty when the desk is free. */
  kind: t.string(),
  targetId: t.string(),
  level: t.u32(),
  startedMicros: t.i64(),
  readyMicros: t.i64(),
});
/** A ship part that the desk could take apart to teach a plan. */
export const ownSpareShipPartProjection = t.row("OwnSpareShipPartRow", {
  id: t.string().primaryKey(),
  definitionId: t.string(),
  /** Where it is, in words. */
  place: t.string(),
});
