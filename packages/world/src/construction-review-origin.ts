import { table, t } from "spacetimedb/server";

/** Where somebody stood before entering a demonstration room. The rooms are gone and nothing writes
 * here any more; the table stays. */
export const constructionReviewOrigin = table(
  { name: "construction_review_origin" },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    reviewInstanceId: t.string(),
    visitId: t.string(),
    instanceId: t.string(),
    deckId: t.string(),
    returnShipId: t.string(),
    returnX: t.f64(),
    returnY: t.f64(),
    locationRevision: t.u64(),
    x: t.f64(),
    y: t.f64(),
    sourceRevision: t.u64(),
    sourceSha256: t.string(),
  },
);
