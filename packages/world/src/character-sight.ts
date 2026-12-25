/**
 * Where in a ship a body is, without the exact position (#511).
 *
 * A visitor sees only the rooms in view, so every view that hides rooms needs to know where the
 * viewer stands, and the crew views also where everybody else stands. Reading the exact positions
 * ran all of them at every step of anybody aboard. Which rooms somebody stands in and sees changes
 * far less often. `character_sight` holds that answer and is written only when it changes, in the
 * same transaction as the position.
 *
 * It is a remembered answer, never an authority. `interior-visibility.ts` uses it only for the same
 * ship, deck and plan, and for exactly the doors that are open now. Otherwise it works the answer
 * out from the exact position, as before. So a missing or old row costs time and never shows more.
 */
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type { characterSight } from "./character-sight-tables";
import type world from "./index";
import { sightOf } from "./interior-visibility";
import { shipPlan } from "./ship-parts-kept";
import { askAgain } from "./standing";
import { checkCargoReach, syncCargoReach } from "./scoped-inventory-authority";

type Sight = Infer<typeof characterSight.rowType>;
type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Character = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;

/** Position for which this module instance last wrote a row. Only saves work: a position that is
 * not the remembered one is worked out again. */
const known = new Map<string, string>();
const MAX_KNOWN = 1024;
const spot = (row: Character) => `${row.shipId}/${row.localX}/${row.localY}`;

function currentSight(db: Db, row: Character): Sight | undefined {
  if (!Number.isFinite(row.localX) || !Number.isFinite(row.localY)) return;
  const location = db.constructionLocation.characterId.find(row.id);
  if (!location || location.instanceId !== row.shipId) return;
  const deck = db.constructionDeck.id.find(location.deckId);
  if (!deck || deck.instanceId !== row.shipId) return;
  const instance = shipPlan(db, row.shipId);
  return instance ? sightOf(db, row, instance, deck) : undefined;
}

/** After a position was written. */
export function syncSight(db: Partial<Db>, row: Character) {
  const sights = db.characterSight;
  if (!sights) return;
  const old = sights.id.find(row.id),
    next = currentSight(db as Db, row);
  if (!next) {
    if (old) sights.id.delete(row.id);
  } else if (!old) sights.insert(next);
  else if (
    (Object.keys(next) as (keyof Sight)[]).some((k) => next[k] !== old[k])
  )
    sights.id.update(next);
  if (known.size >= MAX_KNOWN) known.clear();
  known.set(row.id, spot(row));
  syncCargoReach(db, row);
  askAgain(db, row);
}
/** World step: covers a table that was just added, and a position changed without `saveCharacter`. */
export function checkSight(db: Partial<Db>, row: Character) {
  if (known.get(row.id) !== spot(row)) syncSight(db, row);
  else checkCargoReach(db, row);
}
