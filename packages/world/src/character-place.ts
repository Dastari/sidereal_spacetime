/**
 * Who and where a character is, without the exact position (#498).
 *
 * The `character` row changes at every step somebody walks, and SpacetimeDB runs a view again when
 * any row it read has changed. Almost every view reads the caller's own character to learn who it
 * is, so walking ran all of them 20 times a second. `character_place` repeats the slow columns and
 * is written only when one of them changes.
 *
 * Views do not read it by name: `auth.gameView` hands them a `ctx.db.character` that answers from
 * this row and reads the real `character` row only when a view uses `localX`, `localY` or
 * `sprinting`. So a view always returns what it returned before, and runs again at a step only
 * when it used the position.
 *
 * `character` stays the authority. Reducers read and write it, and every write goes through
 * `saveCharacter` or `insertCharacter`, which bring this row along in the same transaction
 * (character-place.test.ts looks for writes that do not).
 */
import type { Identity } from "spacetimedb";
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type { characterPlace } from "./character-place-tables";
import { rowMemory } from "./access-marks";
import { syncSight } from "./character-sight";
import { syncStationSight } from "./station-ways";
import { headedInstances } from "./construction-instance-head";
import { placedShips } from "./ship-place";
import {
  beginViewRun,
  forThisRun,
  oncePerRun,
  tableOncePerRun,
} from "./view-run";
import type world from "./index";

type Place = Infer<typeof characterPlace.rowType>;
type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type CharacterTable = Db["character"];
type Character = NonNullable<ReturnType<CharacterTable["id"]["find"]>>;
/** Small databases of older tests have no place table; everything then reads `character`. */
type PlaceDb = Pick<Db, "character"> & Partial<Pick<Db, "characterPlace">>;

const isPlaced = (row: { localX: number; localY: number }) =>
  Number.isFinite(row.localX) && Number.isFinite(row.localY);
const placeOf = (row: Character): Place => ({
  id: row.id,
  owner: row.owner,
  name: row.name,
  shipId: row.shipId,
  connected: row.connected,
  placed: isPlaced(row),
});

/** Bring a character's place row in line with its `character` row. */
export function syncPlace(db: PlaceDb, row: Character) {
  const places = db.characterPlace;
  if (!places) return;
  const old = places.id.find(row.id);
  if (!old) return syncAllPlaces(db);
  if (
    old.shipId !== row.shipId ||
    old.connected !== row.connected ||
    old.name !== row.name ||
    old.placed !== isPlaced(row) ||
    !old.owner.isEqual(row.owner)
  )
    places.id.update(placeOf(row));
}
/**
 * All characters at once: the first write after this table was added must not leave an account
 * with a place for only some of its characters.
 */
function syncAllPlaces(db: PlaceDb) {
  const places = db.characterPlace;
  if (!places) return;
  for (const place of [...places.iter()])
    if (!db.character.id.find(place.id)) places.id.delete(place.id);
  for (const row of [...db.character.iter()])
    if (places.id.find(row.id)) syncPlace(db, row);
    else places.insert(placeOf(row));
}
/** World step: fills the table after an upgrade. Costs two counts when nothing is missing. */
export function fillPlaces(db: PlaceDb) {
  if (db.characterPlace && db.characterPlace.count() !== db.character.count())
    syncAllPlaces(db);
}

/**
 * The one way to change a `character` row. Some callers describe only the tables and columns they
 * use; the row they pass on is still the whole stored row.
 */
export function saveCharacter<T extends { id: string; connected: boolean }>(
  ctx: { db: { character: { id: { update(row: T): unknown } } } },
  row: T,
) {
  const saved = saveWalkStep(ctx, row);
  syncSight(ctx.db as Partial<Db>, row as unknown as Character);
  syncStationSight(ctx.db as Partial<Db>, row as unknown as Character);
  return saved;
}
/** One of several short steps of a single walk. Only for `walkFor` (index.ts), which works out what
 * the body sees once, where the walk ends. */
export function saveWalkStep<T extends { id: string; connected: boolean }>(
  ctx: { db: { character: { id: { update(row: T): unknown } } } },
  row: T,
) {
  const saved = ctx.db.character.id.update(row);
  syncPlace(ctx.db as PlaceDb, row as unknown as Character);
  return saved;
}
/** The one way to add a `character` row. */
export function insertCharacter(ctx: { db: PlaceDb }, row: Character) {
  const saved = ctx.db.character.insert(row);
  syncPlace(ctx.db, row);
  syncSight(ctx.db as Partial<Db>, row);
  syncStationSight(ctx.db as Partial<Db>, row);
  return saved;
}

/** A character row whose position is read only when somebody asks for it. */
function placedCharacter(
  db: PlaceDb,
  place: Place,
): Character & { placed: boolean } {
  let row: Character | null | undefined;
  const exact = () => (row ??= db.character.id.find(place.id));
  return {
    id: place.id,
    owner: place.owner,
    name: place.name,
    shipId: place.shipId,
    connected: place.connected,
    placed: place.placed,
    // Enumerable on purpose: a view that copies the row gets a true copy.
    get localX() {
      return exact()?.localX ?? NaN;
    },
    get localY() {
      return exact()?.localY ?? NaN;
    },
    get sprinting() {
      return exact()?.sprinting ?? false;
    },
  };
}
/**
 * Only a stair or a raised walk needs exact coordinates for standing support.
 * Keep flat-deck views independent of individual walking steps.
 */
export function supportedBody(
  body: Pick<Character, "id" | "shipId" | "localX" | "localY"> & {
    placed?: boolean;
  },
  gantryVisit?: string,
) {
  if (gantryVisit) return body;
  const at = (body.placed ?? isPlaced(body)) ? 0 : NaN;
  return { id: body.id, shipId: body.shipId, localX: at, localY: at };
}
/**
 * `db.character` for views. A key without a place row falls back to the real table, which covers
 * the moment between an upgrade and the first world step.
 */
function placedCharacters(db: PlaceDb, memory?: RowMemory) {
  const places = db.characterPlace!;
  // The table is filled for everybody at once: one place row, and an empty ship is truly empty.
  const filled = forThisRun();
  const placesOf = (owner: Identity): Iterable<Place> => {
    const read = (from: Pick<Db, "characterPlace">) =>
      from.characterPlace.by_owner.filter(owner);
    return memory
      ? memory.placesOf(owner, read)
      : places.by_owner.filter(owner);
  };
  function* rows(
    found: Iterable<Place>,
    real: () => Iterable<Character>,
  ): Generator<Character, undefined> {
    let any = false;
    for (const place of found) {
      any = true;
      filled.mark();
      yield placedCharacter(db, place);
    }
    if (!any && !filled.holds()) yield* real();
    return undefined;
  }
  return {
    id: {
      find: oncePerRun((id: string) => {
        const place = memory
          ? memory.ofCharacter("place", id, (from) =>
              from.characterPlace.id.find(id),
            )
          : places.id.find(id);
        if (place) filled.mark();
        return place ? placedCharacter(db, place) : db.character.id.find(id);
      }),
    },
    by_owner: {
      filter: oncePerRun(
        (owner: Identity) => [
          ...rows(placesOf(owner), () => db.character.by_owner.filter(owner)),
        ],
        numberOf,
      ),
    },
    by_ship: {
      filter: (shipId: string) =>
        rows(places.by_ship.filter(shipId), () =>
          db.character.by_ship.filter(shipId),
        ),
    },
    iter: () => db.character.iter(),
    count: () => db.character.count(),
  };
}
const numberOf = (owner: Identity) => owner.__identity__;
/** Rows that say who somebody is and where they belong. A view asks for them again and again. */
const ASKED_OFTEN = {
  gameReadAccess: ["owner", "ofOwner"],
  activeCharacterSession: ["owner", "ofOwner"],
  worldAdmission: ["characterId", "ofCharacter"],
  stationVisit: ["characterId", "ofCharacter"],
  constructionLocation: ["characterId", "ofCharacter"],
  constructionFlightBinding: ["shipId", "ofShip"],
  gameShipAccess: ["shipId", "ofShip"],
  ship: ["id", "ofShip"],
  // No mark stands for these.
  // Ship devices share passenger checks. Doors and crew visibility ask
  // about the same bodies. Read fresh rows when the next view begins.
  constructionPassengerVisit: ["characterId"],
  constructionPassengerGrant: ["id"],
  characterSight: ["id"],
  // Every member of a room pass checks the same station in this view.
  stationPlanHost: ["stationId"],
  evaBody: ["characterId"],
  constructionDeck: ["id"],
  viewMark: ["id"],
} as const satisfies Partial<
  Record<keyof Db, readonly [string, Exclude<keyof RowMemory, "placesOf">?]>
>;
type RowMemory = NonNullable<ReturnType<typeof rowMemory>>;
function placedDb(db: PlaceDb): object {
  const memory = rowMemory(db);
  const out: PropertyDescriptorMap = {
      character: { value: placedCharacters(db, memory), enumerable: true },
      ...placedShips(db as unknown as Parameters<typeof placedShips>[0]),
    },
    tables = db as unknown as Record<string, Record<string, object>>;
  for (const [name, [index, under]] of Object.entries(ASKED_OFTEN)) {
    const table = tables[name],
      found = table?.[index] as { find(key: unknown): unknown } | undefined;
    if (!table || !found) continue;
    const ask = under && (memory?.[under] as RowMemory["ofShip"] | undefined);
    out[name] = {
      enumerable: true,
      value: tableOncePerRun(
        table,
        index,
        index === "owner" ? numberOf : undefined,
        ask &&
          ((key) =>
            ask(name, key as string, (from) =>
              (
                from as unknown as Record<
                  string,
                  Record<string, { find(key: unknown): unknown }>
                >
              )[name][index].find(key),
            )),
      ),
    };
  }
  if ((db as Partial<Db>).constructionInstanceHead)
    out.constructionInstance = {
      enumerable: true,
      value: headedInstances(db as unknown as Db),
    };
  return Object.create(db, out);
}
const placed = new WeakMap<object, object>();
/** The same view context with `db.character` answered from the place rows, the ships and systems from
 * theirs (ship-place.ts), a ship's plan only when it is used (construction-instance-head.ts), and
 * nothing asked twice (view-run.ts). Marks the start of a run. */
export function placedContext<C extends { db: object }>(ctx: C): C {
  const { db } = ctx;
  if (!(db as PlaceDb).characterPlace) return ctx;
  beginViewRun();
  let views = placed.get(db);
  if (!views) placed.set(db, (views = placedDb(db as PlaceDb)));
  return { ...ctx, db: views };
}
