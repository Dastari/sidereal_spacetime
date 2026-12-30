/**
 * Who may see what, worked out once for all views of a person (#616).
 *
 * Nearly every view asks first whether the caller is in the game, aboard which ship and with what right.
 * That is a dozen small rows, read again by each of a hundred views for each person, and it came to a
 * tenth of all the work of the module. The answer changes when somebody logs in, dies, goes aboard or
 * loses a right, and hardly ever otherwise.
 *
 * Two marks in `view_mark` stand for those rows: one for the person, one for the ship. Every reducer gets
 * its tables through `watchedContext`, which moves the mark of a row in the same transaction that writes
 * it, whoever writes it. So a lost right counts at once: the views read the marks, run again, and ask anew.
 *
 * Only a "yes" is ever remembered, only in views, and only while both marks exist. Reducers always ask
 * the rows themselves. A row that somebody changes by hand moves no mark: `checkAccess` compares everything
 * that is remembered with the database once a second.
 */
import type { Identity } from "spacetimedb";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { CHECK_STEPS, sameRows } from "./ship-parts-kept";
import { remembers } from "./ship-place";
import { oncePerRun } from "./view-run";
import { noteChange } from "./view-marks";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Row = Record<string, unknown>;

/** The time of the running transaction. It is the lowest mark given out, so that a transaction that was
 * undone and one in another process of the module never give the same. */
let stamp = 0n;
export const transactionMicros = () => stamp;
const move = (db: object, topic: string) => noteChange(db, topic, stamp);
const whoTopic = (owner: Identity) => "who|" + owner.toHexString(),
  aboardTopic = (shipId: string) => "aboard|" + shipId;
const ownerOf = (db: Partial<Db>, characterId: unknown) =>
  db.character?.id.find(characterId as string)?.owner;
const byOwner = (_: object, row: Row) => [whoTopic(row.owner as Identity)],
  byCharacter = (db: object, row: Row) => {
    const owner = ownerOf(db, row.characterId);
    return owner ? [whoTopic(owner)] : [];
  },
  byShip = (_: object, row: Row) => [aboardTopic(row.shipId as string)],
  byInstance = (_: object, row: Row) => [aboardTopic(row.instanceId as string)],
  byId = (_: object, row: Row) => [aboardTopic(row.id as string)];
/** Every row an answer may rest on, by its unique key, and whose mark it moves. */
const WATCHED = {
  authSession: ["connectionId", byOwner],
  gameReadAccess: ["owner", byOwner],
  activeCharacterSession: ["owner", byOwner],
  characterPlace: ["id", byOwner],
  worldAdmission: [
    "characterId",
    (db: object, row: Row) => [...byOwner(db, row), ...byCharacter(db, row)],
  ],
  stationVisit: ["characterId", byCharacter],
  crewReader: ["characterId", byCharacter],
  stationSeen: ["characterId", byCharacter],
  constructionLocation: ["characterId", byCharacter],
  ship: ["id", byId],
  shipPlace: ["shipId", byShip],
  gameShipAccess: ["shipId", byShip],
  constructionDeck: ["id", byInstance],
  constructionFlightBinding: ["shipId", byShip],
  constructionInstanceHead: ["id", byId],
} as const satisfies Partial<
  Record<keyof Db, readonly [string, (db: object, row: Row) => string[]]>
>;
export const WATCHED_TABLES = Object.keys(WATCHED);

/** Pure in-memory signal for `stepCrewLooks` when dress/appearance tables change in any reducer.
 * Never writes `viewMark`, so it never invalidates views. */
let currentDressEpoch = 0;
let currentAuthSessionEpoch = 0;
const dirtyDress = new Set<string>();
const DRESS_TABLES = {
  inventoryItem: ["id", "characterId"],
  inventoryItemPin: ["itemId", null],
  itemRoll: ["itemId", null],
  characterAppearance: ["characterId", "characterId"],
  evaSuit: ["characterId", "characterId"],
  rescueSuit: ["characterId", "characterId"],
  evaBody: ["characterId", "characterId"],
} as const satisfies Partial<
  Record<keyof Db, readonly [string, string | null]>
>;
export const dressEpoch = () => currentDressEpoch;
export const authSessionEpoch = () => currentAuthSessionEpoch;
export const isDressDirty = (characterId: string) =>
  dirtyDress.has(characterId);
export const clearDressDirty = (characterId: string) => {
  dirtyDress.delete(characterId);
};
export function resetDressTracking() {
  currentDressEpoch++;
  dirtyDress.clear();
}
function noteDressRow(charField: string | null, row: Row | null | undefined) {
  if (!row) return;
  const id = charField ? row[charField] : undefined;
  if (typeof id === "string" && id) {
    if (dirtyDress.size >= 4096) {
      dirtyDress.clear();
      currentDressEpoch++;
    } else dirtyDress.add(id);
  } else currentDressEpoch++;
}
function dressWatchedTable(
  name: keyof typeof DRESS_TABLES,
  table: Table & Record<string, Index>,
) {
  const [key, charField] = DRESS_TABLES[name];
  const out: PropertyDescriptorMap = {
    insert: {
      value: (row: Row) => {
        noteDressRow(charField, row);
        return table.insert(row);
      },
    },
    delete: {
      value: (row: Row) => {
        noteDressRow(charField, row);
        return table.delete!(row);
      },
    },
    clear: {
      value: () => {
        currentDressEpoch++;
        dirtyDress.clear();
        return table.clear!();
      },
    },
  };
  for (const [at, index] of Object.entries(table)) {
    if (!index || typeof index !== "object" || !index.delete) continue;
    out[at] = {
      enumerable: true,
      value: Object.create(index, {
        update: {
          value: (row: Row) => {
            if (charField) noteDressRow(charField, index.find?.(row[key]));
            noteDressRow(charField, row);
            return index.update!(row);
          },
        },
        delete: {
          value: (atKey: unknown) => {
            if (charField) {
              for (const row of index.find
                ? [index.find(atKey)]
                : [...index.filter!(atKey)])
                noteDressRow(charField, row);
            } else currentDressEpoch++;
            return index.delete!(atKey);
          },
        },
      }),
    };
  }
  return Object.create(table, out) as object;
}

type Index = {
  find?(key: unknown): Row | null;
  filter?(key: unknown): Iterable<Row>;
  update?(row: Row): unknown;
  delete?(key: unknown): unknown;
};
type Table = {
  iter(): Iterable<Row>;
  insert(row: Row): unknown;
  delete?(row: Row): unknown;
  clear?(): unknown;
};
function watchedTable(
  db: object,
  name: keyof typeof WATCHED,
  table: Table & Record<string, Index>,
) {
  const [key, topics] = WATCHED[name];
  const isAuthSession = name === "authSession";
  const note = (row: Row | null | undefined, gone = false) => {
    if (isAuthSession) currentAuthSessionEpoch++;
    if (!row) return;
    for (const topic of topics(db, row))
      // What is taken away never makes a mark: a ship and its rows go one after the other.
      if (!gone || (db as Db).viewMark.id.find(topic)) move(db, topic);
  };
  const out: PropertyDescriptorMap = {
    insert: {
      value: (row: Row) => {
        note(row);
        return table.insert(row);
      },
    },
    delete: {
      value: (row: Row) => {
        note(row, true);
        const gone = table.delete!(row);
        if (name === "ship") forgetShip(db as Db, row.id);
        return gone;
      },
    },
    clear: {
      value: () => {
        for (const row of [...table.iter()]) note(row, true);
        return table.clear!();
      },
    },
  };
  for (const [at, index] of Object.entries(table)) {
    if (!index || typeof index !== "object" || !index.delete) continue;
    out[at] = {
      enumerable: true,
      value: Object.create(index, {
        update: {
          value: (row: Row) => {
            // Who had the row before loses it.
            note(index.find!(row[key]), true);
            note(row);
            return index.update!(row);
          },
        },
        delete: {
          value: (at: unknown) => {
            for (const row of index.find
              ? [index.find(at)]
              : [...index.filter!(at)])
              note(row, true);
            const gone = index.delete!(at);
            if (name === "ship") forgetShip(db as Db, at);
            return gone;
          },
        },
      }),
    };
  }
  return Object.create(table, out) as object;
}
/** The rows of a ship that is gone may follow it later in the same transaction. */
function forgetShip(db: Db, shipId: unknown) {
  if (typeof shipId === "string") db.viewMark.id.delete(aboardTopic(shipId));
}
const WATCHED_DB = Symbol("watchedDb");
const watched = new WeakMap<object, object>();
export const isWatchedDb = (db: object) => WATCHED_DB in db;
/** The tables of a reducer, so that every write of a watched row moves its mark. */
export function watchedDb<T extends object>(db: T): T {
  if (!(db as Partial<Db>).viewMark) return db;
  let out = watched.get(db);
  if (!out) {
    const tables = db as Record<string, Table & Record<string, Index>>;
    const props: PropertyDescriptorMap = Object.fromEntries(
      (Object.keys(WATCHED) as (keyof typeof WATCHED)[]).map((name) => [
        name,
        { enumerable: true, value: watchedTable(db, name, tables[name]!) },
      ]),
    );
    for (const name of Object.keys(
      DRESS_TABLES,
    ) as (keyof typeof DRESS_TABLES)[]) {
      if (tables[name])
        props[name] = {
          enumerable: true,
          value: dressWatchedTable(name, tables[name]!),
        };
    }
    props[WATCHED_DB] = { value: true };
    out = Object.create(db, props) as object;
    watched.set(db, out);
    watched.set(out, out);
  }
  return out as T;
}
/** `ctx` itself with watched tables: the module has one context for all its reducers. */
export function watchedContext<
  C extends { db: object; timestamp: { microsSinceUnixEpoch: bigint } },
>(ctx: C): C {
  stamp = ctx.timestamp.microsSinceUnixEpoch;
  (ctx as { db: object }).db = watchedDb(ctx.db);
  return ctx;
}

/**
 * The rows themselves, for views: the same row until its mark moves. A hundred views of one person ask for
 * them at every step, and then only read the two marks. A row that is missing is remembered as well.
 */
type Read<R> = (db: Db) => R;
interface Rows {
  mark: bigint;
  /** Each with the way to read it, which `checkAccess` uses again. */
  known: Map<string, { row: unknown; read: Read<unknown> }>;
  /** The characters that belong to this person as long as the mark stands. */
  people: Set<string>;
}
const rowsUnder = new Map<string, Rows>();
/** Whom a character belonged to when their place was read. Counts only while `people` says so. */
const topicOfCharacter = new Map<string, string>();
export function rowMemory(db: object) {
  const marks = (db as Partial<Db>).viewMark?.id;
  if (!marks) return undefined;
  const markOf = oncePerRun((topic: string) => marks.find(topic)?.mark);
  const under = (topic: string) => {
    const mark = markOf(topic);
    if (mark === undefined) return undefined;
    let rows = rowsUnder.get(topic);
    if (rows?.mark !== mark) {
      if (rowsUnder.size >= 4096) rowsUnder.clear();
      rows = { mark, known: new Map(), people: new Set() };
      rowsUnder.set(topic, rows);
    }
    return rows;
  };
  const remember = <R>(rows: Rows | undefined, key: string, read: Read<R>) => {
    const had = rows?.known.get(key);
    if (had) return had.row as R;
    const row = read(db as Db);
    if (row && typeof row === "object") Object.freeze(row);
    rows?.known.set(key, { row, read });
    return row;
  };
  return {
    ofOwner: <R>(table: string, owner: Identity, read: Read<R>) =>
      remember(under(whoTopic(owner)), table, read),
    ofShip: <R>(table: string, shipId: string, read: Read<R>) =>
      remember(under(aboardTopic(shipId)), table, read),
    ofCharacter<R>(table: string, id: string, read: Read<R>) {
      const topic = topicOfCharacter.get(id),
        rows = topic === undefined ? undefined : under(topic);
      return remember(
        rows?.people.has(id) ? rows : undefined,
        table + id,
        read,
      );
    },
    /** All places of one owner, which also says whose the characters are. */
    placesOf<P extends { id: string; owner: Identity }>(
      owner: Identity,
      read: Read<Iterable<P>>,
    ) {
      const topic = whoTopic(owner),
        rows = under(topic),
        places = remember(rows, "places", (db) => [...read(db)]);
      if (rows && rows.people.size < places.length) {
        if (topicOfCharacter.size >= 4096) topicOfCharacter.clear();
        for (const { id } of places) {
          rows.people.add(id);
          topicOfCharacter.set(id, topic);
        }
      }
      return places;
    },
  };
}

/** For tests, where every world gives its people and ships the same ids and marks. */
export function forgetAccess() {
  rowsUnder.clear();
  topicOfCharacter.clear();
  answers.clear();
  checked.clear();
  resetDressTracking();
}

interface Answers {
  who: bigint;
  shipId: string;
  aboard: bigint;
  known: Map<string, object>;
}
const answers = new Map<unknown, Answers>();
/**
 * What `ask` says about the caller and one ship, asked once for all their views until a mark moves.
 * What `ask` says is a yes; it says `keep` when that rests on watched rows only.
 */
export function rememberedAccess<T extends object>(
  db: object,
  sender: Identity,
  question: string,
  ask: () => { shipId: string; value: T; keep: boolean } | undefined,
): T | undefined {
  if (!remembers(db)) return ask()?.value;
  const marks = (db as Partial<Db>).viewMark?.id,
    who = marks?.find(whoTopic(sender))?.mark;
  if (!marks || who === undefined) return ask()?.value;
  const key = sender.__identity__,
    old = answers.get(key);
  let fits = false;
  if (
    old?.who === who &&
    marks.find(aboardTopic(old.shipId))?.mark === old.aboard
  ) {
    const known = old.known.get(question);
    if (known) return known as T;
    fits = true;
  }
  const answer = ask();
  if (!answer?.keep) return answer?.value;
  const { shipId, value } = answer;
  if (fits && old!.shipId === shipId) old!.known.set(question, value);
  else if (!fits) {
    const aboard = marks.find(aboardTopic(shipId))?.mark;
    if (aboard !== undefined) {
      if (answers.size >= 512) answers.clear();
      answers.set(key, {
        who,
        shipId,
        aboard,
        known: new Map([[question, value]]),
      });
    }
  }
  return value;
}

/** Every row that a person's answers rest on. Those of the ship come last. */
function rowsOf(db: Db, actor: { id: string; owner: Identity }) {
  const admission = db.worldAdmission.characterId.find(actor.id),
    location = db.constructionLocation.characterId.find(actor.id),
    shipId = admission?.shipId ?? "";
  return {
    shipId,
    who: [
      admission,
      location,
      db.stationVisit.characterId.find(actor.id),
      db.gameReadAccess.owner.find(actor.owner),
      db.activeCharacterSession.owner.find(actor.owner),
      db.characterPlace.id.find(actor.id),
      ...db.authSession.by_owner.filter(actor.owner),
    ],
    aboard: [
      db.ship.id.find(shipId),
      db.shipPlace.shipId.find(shipId),
      db.gameShipAccess.shipId.find(shipId),
      db.constructionFlightBinding.shipId.find(shipId),
      db.constructionInstanceHead.id.find(shipId),
      location && db.constructionDeck.id.find(location.deckId),
    ],
  };
}
const list = (rows: unknown) =>
  (Array.isArray(rows) ? rows : [rows]).map((row: unknown) => row ?? {});
const sameAs = (a: unknown, b: unknown) =>
  // Both ways: a row that was missing equals only one that still is.
  sameRows(list(a), list(b)) && sameRows(list(b), list(a));
const checked = new Map<
  string,
  { marks: string; who: unknown[]; aboard: unknown[] }
>();
/**
 * World step: makes the marks that are missing after an upgrade, and finds what somebody changed by hand,
 * with SQL, which moves no mark. Everything that is remembered is read again once a second, a part of it at
 * each step, and a difference moves the mark. It needs no list of who writes what.
 */
export function checkAccess(
  db: Db,
  people: readonly { id: string; owner: Identity }[],
  tick: number,
) {
  const now = tick % CHECK_STEPS,
    markOf = (topic: string) => db.viewMark.id.find(topic)?.mark,
    changed = (topic: string) => {
      console.warn("[access-marks] a row was changed without a mark");
      move(db, topic);
    };
  let at = 0;
  for (const [topic, { mark, known }] of rowsUnder) {
    if (at++ % CHECK_STEPS !== now || markOf(topic) !== mark) continue;
    for (const { row, read } of known.values())
      if (!sameAs(row, read(db))) {
        changed(topic);
        break;
      }
  }
  if (checked.size > 4 * people.length + 64) checked.clear();
  for (const [i, actor] of people.entries()) {
    if (checked.has(actor.id) && i % CHECK_STEPS !== now) continue;
    const { shipId, who, aboard } = rowsOf(db, actor),
      topics = [whoTopic(actor.owner), aboardTopic(shipId)],
      read = () => topics.map((topic) => markOf(topic) ?? "").join();
    if (!shipId || !db.ship.id.find(shipId)) continue;
    for (const topic of topics)
      if (markOf(topic) === undefined) move(db, topic);
    const old = checked.get(actor.id);
    if (old?.marks !== read()) {
      // Nothing to compare with since the last change: whatever was remembered meanwhile is asked again.
      answers.delete(actor.owner.__identity__);
      if (old) move(db, topics[0]);
    } else {
      if (!sameAs(old.who, who)) changed(topics[0]);
      if (!sameAs(old.aboard, aboard)) changed(topics[1]);
    }
    checked.set(actor.id, { marks: read(), who, aboard });
  }
}
