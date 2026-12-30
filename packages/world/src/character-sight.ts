/**
 * Where in a ship a body is, without the exact position (#511).
 *
 * A visitor sees only the rooms in view, so every view that hides rooms needs to know where the
 * viewer stands, and the crew views also where everybody else stands. Reading the exact positions
 * ran all of them at every step of anybody aboard. Which rooms somebody stands in and sees changes
 * far less often. `character_sight` holds that answer and is written only when it changes, in the
 * same transaction as the position.
 *
 * Automatic prefab doors are tracked once per deck in `deck_auto_doors` (#3310) so walking near a
 * door another crewmate already holds open, or changing rooms without changing the deck's open-door
 * union, does not rewrite `character_sight` or invalidate every visitor's visibility views.
 *
 * Both tables are remembered answers, never authorities. `interior-visibility.ts` uses them only
 * for the same ship, deck and plan, and for exactly the doors that are open now. Otherwise it works
 * the answer out from the exact position, as before. So a missing or old row costs time and never
 * shows more.
 */
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type { characterSight, deckAutoDoors } from "./character-sight-tables";
import type world from "./index";
import { deckAutoDoorsOf, sightOf } from "./interior-visibility";
import { shipPlan } from "./ship-parts-kept";
import { askAgain } from "./standing";
import { checkCargoReach, syncCargoReach } from "./scoped-inventory-authority";

type Sight = Infer<typeof characterSight.rowType>;
type DeckAutoDoors = Infer<typeof deckAutoDoors.rowType>;
type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Character = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;

/** Position for which this module instance last wrote a row. Only saves work: a position that is
 * not the remembered one is worked out again. */
const known = new Map<string, string>();
const MAX_KNOWN = 1024;
const MAX_DECK_VISITORS = 512;
const spot = (row: Character) => `${row.shipId}/${row.localX}/${row.localY}`;

export interface ShipSightBatch {
  readonly characters: Set<string>;
  readonly decks: Map<string, string>;
}

export function createShipSightBatch(): ShipSightBatch {
  return { characters: new Set(), decks: new Map() };
}

function currentSight(db: Db, row: Character): Sight | undefined {
  if (!Number.isFinite(row.localX) || !Number.isFinite(row.localY)) return;
  const location = db.constructionLocation.characterId.find(row.id);
  if (!location || location.instanceId !== row.shipId) return;
  const deck = db.constructionDeck.id.find(location.deckId);
  if (!deck || deck.instanceId !== row.shipId) return;
  const instance = shipPlan(db, row.shipId);
  return instance ? sightOf(db, row, instance, deck) : undefined;
}

function writeSightRow(db: Partial<Db>, row: Character) {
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
}

/** Update the deck-level automatic open-door union row. Returns true iff the row changed. */
function syncDeckAutoDoors(
  db: Partial<Db>,
  instanceId: string,
  deckId: string,
): boolean {
  const table = db.deckAutoDoors;
  if (!table || !instanceId || !deckId) return false;
  const old = table.id.find(deckId);
  const deck = db.constructionDeck?.id.find(deckId);
  const instance =
    deck && deck.instanceId === instanceId
      ? shipPlan(db as Db, instanceId)
      : undefined;
  const next: DeckAutoDoors | undefined =
    instance && deck ? deckAutoDoorsOf(db, instance, deck) : undefined;
  if (!next) {
    if (!old) return false;
    table.id.delete(deckId);
    return true;
  }
  if (!old) {
    table.insert(next);
    return true;
  }
  if (
    old.instanceId === next.instanceId &&
    old.plan === next.plan &&
    old.membersJson === next.membersJson &&
    old.openDoorsJson === next.openDoorsJson
  )
    return false;
  table.id.update(next);
  return old.openDoorsJson !== next.openDoorsJson || old.plan !== next.plan;
}

/** Keep non-owner visitors on a deck synchronized when its automatic open-door set changes. */
function refreshDeckVisitorSights(
  db: Partial<Db>,
  instanceId: string,
  deckId: string,
  skip?: ReadonlySet<string>,
) {
  if (
    !db.characterSight ||
    !db.constructionLocation?.by_instance ||
    !db.character?.id
  )
    return;
  const instance = shipPlan(db as Db, instanceId);
  if (!instance) return;
  let scanned = 0;
  for (const at of db.constructionLocation.by_instance.filter(instanceId)) {
    if (++scanned > MAX_DECK_VISITORS) break;
    if (at.deckId !== deckId || skip?.has(at.characterId)) continue;
    const body = db.character.id.find(at.characterId);
    if (!body || body.shipId !== instanceId) continue;
    if (instance.owner.isEqual(body.owner)) continue;
    writeSightRow(db, body);
  }
}

/** Record a character (and any ship decks they left/entered) for post-walk settlement. */
export function queueShipSight(
  db: Partial<Db>,
  batch: ShipSightBatch,
  characterId: string,
  beforeInstanceId?: string,
  beforeDeckId?: string,
) {
  batch.characters.add(characterId);
  if (beforeInstanceId && beforeDeckId)
    batch.decks.set(beforeDeckId, beforeInstanceId);
  const old = db.characterSight?.id.find(characterId);
  if (old?.instanceId && old.deckId)
    batch.decks.set(old.deckId, old.instanceId);
  const loc = db.constructionLocation?.characterId.find(characterId);
  if (loc?.instanceId && loc.deckId)
    batch.decks.set(loc.deckId, loc.instanceId);
}

/** Two-phase world-step settlement: update per-deck automatic doors once, then sync character sight. */
export function flushShipSights(db: Partial<Db>, batch: ShipSightBatch) {
  if (!batch.characters.size && !batch.decks.size) return;
  const changedDecks: [string, string][] = [];
  for (const [deckId, instanceId] of batch.decks) {
    if (syncDeckAutoDoors(db, instanceId, deckId))
      changedDecks.push([instanceId, deckId]);
  }
  for (const characterId of batch.characters) {
    const row = db.character?.id.find(characterId);
    if (!row) continue;
    writeSightRow(db, row);
    if (known.size >= MAX_KNOWN) known.clear();
    known.set(row.id, spot(row));
    syncCargoReach(db, row);
    askAgain(db, row);
  }
  for (const [instanceId, deckId] of changedDecks)
    refreshDeckVisitorSights(db, instanceId, deckId, batch.characters);
}

/** After a position was written. */
export function syncSight(db: Partial<Db>, row: Character) {
  const sights = db.characterSight;
  if (!sights) return;
  const old = sights.id.find(row.id);
  const loc = db.constructionLocation?.characterId.find(row.id);
  const currentInstance =
    loc && loc.instanceId === row.shipId ? loc.instanceId : undefined;
  const currentDeck = currentInstance ? loc!.deckId : undefined;
  const changedDecks: [string, string][] = [];
  if (
    old?.instanceId &&
    old.deckId &&
    (old.instanceId !== currentInstance || old.deckId !== currentDeck)
  ) {
    if (syncDeckAutoDoors(db, old.instanceId, old.deckId))
      changedDecks.push([old.instanceId, old.deckId]);
  }
  if (currentInstance && currentDeck) {
    if (syncDeckAutoDoors(db, currentInstance, currentDeck))
      changedDecks.push([currentInstance, currentDeck]);
  }
  writeSightRow(db, row);
  const skip = new Set([row.id]);
  for (const [instanceId, deckId] of changedDecks)
    refreshDeckVisitorSights(db, instanceId, deckId, skip);
  if (known.size >= MAX_KNOWN) known.clear();
  known.set(row.id, spot(row));
  syncCargoReach(db, row);
  askAgain(db, row);
}

/** World step: covers a table that was just added, and a position changed without `saveCharacter`. */
export function checkSight(
  db: Partial<Db>,
  row: Character,
  batch?: ShipSightBatch,
) {
  if (known.get(row.id) !== spot(row)) {
    if (batch) queueShipSight(db, batch, row.id);
    else syncSight(db, row);
  } else checkCargoReach(db, row);
}
