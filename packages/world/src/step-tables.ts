/**
 * The people, stations and sessions that one transaction asks for again and again (#2544).
 *
 * A lookup is a call to the host and decodes the whole row. A step with 40 people on a station asked
 * for each of their visits 25 times and for each body 18 times, and a shot asks ten times where its
 * gunner stands. During a step or a command `ctx.db` answers a question for the same row from memory,
 * and every write through it brings the memory along. All code of a transaction writes through this
 * `ctx.db`, whatever table name or index it uses, so nobody has to note a write by hand. The memory
 * ends with the step or command, so it never holds another moment of the world.
 *
 * Everybody gets a row of their own, as from the database: whoever changes it changes only theirs.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Row = Record<string, unknown>;
type Index = {
  find?(key: unknown): Row | null | undefined;
  filter?(key: unknown): Iterable<Row>;
  update?(row: Row): Row;
  delete?(key: unknown): unknown;
};
type Handle = Record<string, unknown> & {
  insert?(row: Row): Row;
  delete?(row: Row): unknown;
  clear?(): unknown;
  iter?(): Iterable<Row>;
};

/** The primary key of each table that is remembered, and a list of rows that is asked for as often. */
export const REMEMBERED = {
  character: ["id"],
  stationVisit: ["characterId", "by_station"],
  watchPerson: ["characterId", "by_station"],
  stationPlanHost: ["stationId"],
  stationTester: ["owner"],
  stationSight: ["characterId"],
  stationSeen: ["characterId"],
  crewSpot: ["characterId"],
  worldAdmission: ["characterId"],
  worldSystem: ["id"],
  authSession: ["connectionId", "by_owner"],
  gameplayClient: ["owner"],
  gameReadAccess: ["owner"],
  activeCharacterSession: ["owner"],
  input: ["characterId"],
  inputControl: ["characterId"],
  connectionPresence: ["connectionId"],
  retiredIdentity: ["source"],
  characterVitals: ["characterId"],
  characterProgress: ["characterId"],
  characterPlace: ["id"],
  characterQuest: ["id"],
  constructionLocation: ["characterId"],
  crewSpotRoom: ["id", "by_character"],
  crewStance: ["characterId"],
  crewReader: ["characterId"],
  couchSeat: ["characterId"],
  arenaFighter: ["characterId"],
  combatAction: ["characterId"],
  combatAim: ["characterId"],
  weaponEnergy: ["itemId"],
  substanceState: ["characterId"],
  inventoryItem: ["id", "by_character"],
  inventoryItemPin: ["itemId"],
  itemRoll: ["itemId"],
  inventoryContainerScope: ["containerId", "by_instance_deck"],
  // One station serves everybody on it. A line of machines is a large row.
  stationBerthClaim: ["shipId", "by_station"],
  stationDoorState: ["id", "by_station"],
  stationHatch: ["key", "by_station"],
  stationSectionPower: ["id", "by_station"],
  areaWarning: ["characterId", "by_station"],
  droneArena: ["arenaId"],
  stationDrone: ["id", "by_arena"],
  watchSignalState: ["stationId"],
  factoryLine: ["id", "by_instance"],
  contentDefinition: ["definitionRef"],
  ruleHealth: ["definition"],
} as const satisfies Partial<
  Record<keyof Db, readonly [key: string, list?: string]>
>;

/** What a key is known by. Undefined is a question that is not remembered, such as a range. */
function nameOf(key: unknown): string | bigint | undefined {
  if (typeof key === "string") return key;
  if (
    Array.isArray(key) &&
    key.length === 2 &&
    typeof key[0] === "string" &&
    typeof key[1] === "string"
  )
    return `${key[0].length}:${key[0]}:${key[1]}`;
  const identity = (key as { __identity__?: unknown } | undefined)
    ?.__identity__;
  return typeof identity === "bigint" ? identity : undefined;
}

/** Counts the steps and commands. A table forgets when it is next asked: most commands ask few of them,
 * and to empty them all cost more than a small command itself. */
let moment = 0;

function rememberTable(
  table: Handle,
  key: string,
  list?: string,
  visits = false,
) {
  const rows = new Map<string | bigint, Row | null>(),
    lists = new Map<string | bigint, Row[]>();
  let of = moment;
  let all: Row[] | undefined;
  const forgetLists = () => {
    lists.clear();
    all = undefined;
  };
  const forget = () => {
    rows.clear();
    forgetLists();
    of = moment;
  };
  const current = () => {
    if (of !== moment) forget();
  };
  const own = (row: Row | null) => row && { ...row };
  const written = (row: Row) => {
    current();
    const name = nameOf(row[key]);
    if (name === undefined) forget();
    else rows.set(name, { ...row });
    forgetLists();
    return row;
  };
  const primary = table[key] as Required<Index>;
  const handle: Handle = Object.create(table, {
    insert: { value: (row: Row) => written(table.insert!(row)) },
    delete: {
      value: (row: Row) => {
        forget();
        return table.delete!(row);
      },
    },
    clear: {
      value: () => {
        forget();
        return table.clear!();
      },
    },
  });
  // Hatches, doors, positions and looks ask for all station visits in the same
  // transaction. Keep their iteration order separate from the by_station index.
  if (visits && table.iter)
    Object.defineProperty(handle, "iter", {
      value: () => {
        current();
        if (!all) {
          all = [...table.iter!()];
          for (const row of all) rows.set(nameOf(row[key])!, row);
        }
        return all.map((row) => ({ ...row })).values();
      },
    });
  for (const [accessor, value] of Object.entries(table)) {
    if (!value || typeof value !== "object") continue;
    const index = value as Index;
    const out: Index = Object.create(index);
    // A deletion by another index can be of any row.
    if (index.delete)
      Object.defineProperty(out, "delete", {
        configurable: true,
        value: (at: unknown) => {
          forget();
          return index.delete!(at);
        },
      });
    if (index.update)
      Object.defineProperty(out, "update", {
        value: (row: Row) => {
          const saved = index.update!(row);
          written(row);
          return saved;
        },
      });
    if (accessor === key)
      Object.defineProperties(out, {
        find: {
          value: (at: unknown) => {
            const name = nameOf(at);
            if (name === undefined) return primary.find(at);
            current();
            let row = rows.get(name);
            if (row === undefined)
              rows.set(name, (row = primary.find(at) ?? null));
            return own(row);
          },
        },
        delete: {
          value: (at: unknown) => {
            const name = nameOf(at),
              gone = primary.delete(at);
            current();
            if (name === undefined) forget();
            else rows.set(name, null);
            forgetLists();
            return gone;
          },
        },
      });
    if (accessor === list)
      Object.defineProperty(out, "filter", {
        value: (at: unknown) => {
          const name = nameOf(at);
          if (name === undefined) return index.filter!(at);
          current();
          let found = lists.get(name);
          if (!found) {
            lists.set(name, (found = [...index.filter!(at)]));
            for (const row of found) rows.set(nameOf(row[key])!, row);
          }
          return found.map((row) => ({ ...row })).values();
        },
      });
    Object.defineProperty(handle, accessor, { value: out, enumerable: true });
  }
  return handle;
}

const kept = new WeakMap<object, object>();
const remembers = new WeakSet<object>();
/** The same context with a `db` that remembers, for as long as `run` takes: a step of the world or one
 * command of a player. */
export function rememberingTables<C extends { db: object }, T>(
  ctx: C,
  run: () => T,
): T {
  const { db } = ctx;
  // A command that wakes the world: its steps share the memory.
  if (remembers.has(db)) return run();
  let wrapped = kept.get(db);
  if (!wrapped) {
    const tables: PropertyDescriptorMap = {};
    for (const [name, keys] of Object.entries(REMEMBERED)) {
      const [key, list] = keys as readonly [string, string?];
      const table = (db as Record<string, Handle | undefined>)[name];
      // Small databases of tests have only some of the tables.
      if (!(table?.[key] as Index | undefined)?.find) continue;
      tables[name] = {
        value: rememberTable(table!, key, list, name === "stationVisit"),
        enumerable: true,
      };
    }
    wrapped = Object.create(db, tables) as object;
    kept.set(db, wrapped);
    remembers.add(wrapped);
  }
  moment++;
  ctx.db = wrapped;
  try {
    return run();
  } finally {
    ctx.db = db;
    moment++;
  }
}
