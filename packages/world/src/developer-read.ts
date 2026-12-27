/**
 * What developer mode reads (#876). These are procedures: an answer goes to the one who asked and
 * nowhere else, so nobody subscribes to anything and an ordinary player pays nothing. Each asks
 * for `developer.inspect` before it reads a row.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  isInventoryItem,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import {
  isDeveloperKind,
  readableName,
  type DeveloperKind,
} from "@sidereal/sim/developer-inspect";
import {
  systemCenter,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { shipToWorld } from "@sidereal/sim/eva";
import { FLOOR_PLATE_M } from "./construction-standing-support";
import { bodyPresentation } from "./crew-presentation";
import { itemDefinitions } from "./item-definitions";
import { requireDeveloper } from "./developer";
import { publishedDesignAboard } from "./developer-draft-vessel";
import { leftCharacterSafety } from "./developer-safety";
import { furnishingState } from "./ship-furnishings-tables";
import { publishedShipExterior } from "./shared-world-views";
import {
  allShipMotions,
  shipMotionOf,
  type ShipMotionRow,
} from "./ship-motion";
import { archiveJson } from "./ship-operator";
import { liveSystemMap } from "./system-map";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Tables = Readonly<Record<string, SchemaTable>>;
interface SchemaTable {
  readonly columns: Readonly<Record<string, unknown>>;
  readonly resolvedIndexes: readonly {
    readonly name: string;
    readonly unique: boolean;
    readonly columns: readonly string[];
  }[];
}
type Row = Readonly<Record<string, unknown>>;
type Handle = { iter(): Iterable<Row> } & Record<
  string,
  { find(key: string): Row | null; filter(key: string): Iterable<Row> }
>;

const clean = (text: string, most: number, what: string) => {
  if (text.length > most) throw new SenderError(`${what} is too long`);
  return text.trim();
};

// ------------------------------------------------------------------ where things are

export interface DeveloperPlace {
  systemId: string;
  x: number;
  y: number;
  heading?: number;
}
function vesselPose(db: Db, id: string) {
  const host = db.stationPlanHost.stationId.find(id);
  if (host) return { ...host, station: true };
  const ship = shipMotionOf<ShipMotionRow>(db, id);
  return ship && { ...ship, station: false };
}
function vesselPlace(db: Db, id: string): DeveloperPlace | undefined {
  const at = vesselPose(db, id);
  return at && { systemId: at.systemId, x: at.x, y: at.y, heading: at.heading };
}
const vesselName = (db: Db, id: string) =>
  db.stationPlanHost.stationId.find(id)?.name ?? db.ship.id.find(id)?.name;
function personPlace(db: Db, id: string): DeveloperPlace | undefined {
  const outside = db.evaBody.characterId.find(id);
  if (outside)
    return { systemId: outside.systemId, x: outside.x, y: outside.y };
  const person = db.character.id.find(id),
    floor = person && vesselPose(db, person.shipId);
  if (!person || !floor || !Number.isFinite(person.localX + person.localY))
    return undefined;
  const [x, y] = shipToWorld(
    { x: floor.x, y: floor.y, heading: floor.heading } as Parameters<
      typeof shipToWorld
    >[0],
    [person.localX, person.localY],
  );
  return { systemId: floor.systemId, x, y };
}
/** The ship, station or person that holds an item, through any bags. */
function itemHolder(
  db: Db,
  item: Row,
): { kind: DeveloperKind; id: string } | undefined {
  let containerId = String(item.containerId);
  if (item.characterId) return { kind: "person", id: String(item.characterId) };
  for (let depth = 0; depth < 8; depth++) {
    const box = db.inventoryContainer.id.find(containerId);
    if (!box) return undefined;
    if (box.characterId) return { kind: "person", id: box.characterId };
    if (box.shipId)
      return {
        kind: db.stationPlanHost.stationId.find(box.shipId)
          ? "station"
          : "ship",
        id: box.shipId,
      };
    const bag = box.parentItemId && db.inventoryItem.id.find(box.parentItemId);
    if (!bag) return undefined;
    if (bag.characterId) return { kind: "person", id: bag.characterId };
    containerId = bag.containerId;
  }
  return undefined;
}
const itemName = (definitionId: string) =>
  isInventoryItem(definitionId)
    ? inventoryDefinition(definitionId).name
    : readableName(definitionId);

// ------------------------------------------------------------------ search

export interface DeveloperFound {
  kind: DeveloperKind;
  id: string;
  name: string;
  detail: string;
  /** The ship or station it is on. */
  vesselId?: string;
  at?: DeveloperPlace;
}
const personFound = (db: Db, p: Row): DeveloperFound => {
  const id = String(p.id),
    vesselId = String(p.shipId),
    outside = !!db.evaBody.characterId.find(id);
  return {
    kind: "person",
    id,
    name: String(p.name),
    detail: [
      p.connected ? "here now" : "away",
      outside ? "outside" : vesselName(db, vesselId),
    ]
      .filter(Boolean)
      .join(" · "),
    vesselId: outside ? undefined : vesselId,
    at: personPlace(db, id),
  };
};
const itemFound = (db: Db, item: Row): DeveloperFound => {
  const holder = itemHolder(db, item),
    vesselId =
      holder?.kind === "person"
        ? db.character.id.find(holder.id)?.shipId
        : holder?.id;
  return {
    kind: "item",
    id: String(item.id),
    name: itemName(String(item.definitionId)),
    detail: [
      Number(item.quantity) > 1 ? `${item.quantity} pieces` : "",
      !holder
        ? "nobody holds it"
        : holder.kind === "person"
          ? `with ${db.character.id.find(holder.id)?.name ?? "somebody"}`
          : `on ${vesselName(db, holder.id) ?? "a vessel"}`,
    ]
      .filter(Boolean)
      .join(" · "),
    vesselId,
    at: !holder
      ? undefined
      : holder.kind === "person"
        ? personPlace(db, holder.id)
        : vesselPlace(db, holder.id),
  };
};
const stationFound = (host: Row): DeveloperFound => ({
  kind: "station",
  id: String(host.stationId),
  name: String(host.name),
  detail: `${host.planId} r${host.planRevision} · ${host.stage}`,
  at: {
    systemId: String(host.systemId),
    x: host.x as number,
    y: host.y as number,
    heading: host.heading as number,
  },
});
const shipFound = (db: Db, id: string, name?: string): DeveloperFound => {
  const instance = db.constructionInstance.id.find(id),
    published = publishedDesignAboard(db, id),
    design = published
      ? `${published.name}, published rev ${published.revision}`
      : (instance?.blueprintId.split(":").slice(1).join(" ") ?? "");
  return {
    kind: "ship",
    id,
    name: name || "Ship without a name",
    detail: design || "no design",
    at: vesselPlace(db, id),
  };
};
const bodyFound = (db: Db, body: Row): DeveloperFound => {
  const m = db.bodyWorldMotion.bodyId.find(String(body.id));
  return {
    kind: "body",
    id: String(body.id),
    name:
      String(body.name || "") ||
      readableName(String(body.authoredKey || body.id)),
    detail: readableName(String(body.kind)),
    at: m
      ? { systemId: m.systemId, x: m.x, y: m.y }
      : { systemId: String(body.systemId), x: 0, y: 0 },
  };
};
const rockFound = (rock: Row): DeveloperFound => ({
  kind: "rock",
  id: String(rock.id),
  name: readableName(String(rock.id)),
  detail: `${readableName(String(rock.fieldId))} · ${Math.round(Number(rock.radius))} m`,
  at: {
    systemId: String(rock.systemId),
    x: rock.x as number,
    y: rock.y as number,
  },
});
const ON_SHELF: Record<
  DeveloperKind,
  (db: Db, within: string) => Iterable<{ row: Row; words: string }>
> = {
  *ship(db) {
    for (const m of allShipMotions<ShipMotionRow>(db)) {
      const row = db.ship.id.find(m.shipId);
      yield {
        row: { id: m.shipId, name: row?.name ?? "" },
        words: `${row?.name} ${db.constructionInstance.id.find(m.shipId)?.blueprintId}`,
      };
    }
  },
  *station(db) {
    for (const row of db.stationPlanHost.iter())
      yield { row, words: `${row.name} ${row.planId}` };
  },
  *person(db, within) {
    for (const row of within
      ? db.character.by_ship.filter(within)
      : db.character.iter())
      yield { row, words: row.name };
  },
  *item(db, within) {
    const rows = within
      ? db.inventoryItem.by_character.filter(within)
      : db.inventoryItem.iter();
    for (const row of rows)
      yield { row, words: `${itemName(row.definitionId)} ${row.definitionId}` };
  },
  *body(db) {
    for (const row of db.systemBody.iter())
      yield {
        row,
        words: `${row.name ?? ""} ${readableName(row.authoredKey)} ${row.kind}`,
      };
  },
  *rock(db) {
    for (const row of db.fieldAsteroid.iter())
      yield { row, words: `${readableName(row.id)} ${row.resourcesJson}` };
  },
  *system(db) {
    for (const row of db.worldSystem.iter())
      yield { row, words: `${row.id} ${mapOf(db, row.id).name}` };
  },
};
const mapOf = (db: Db, id: string) =>
  JSON.parse(liveSystemMap({ db }, id).documentJson) as SystemMapDocument;
function found(db: Db, kind: DeveloperKind, row: Row): DeveloperFound {
  if (kind === "person") return personFound(db, row);
  if (kind === "item") return itemFound(db, row);
  if (kind === "station") return stationFound(row);
  if (kind === "ship") return shipFound(db, String(row.id), String(row.name));
  if (kind === "body") return bodyFound(db, row);
  if (kind === "rock") return rockFound(row);
  const id = String(row.id),
    map = mapOf(db, id),
    { x, y } = systemCenter(map);
  return {
    ...{ kind, id, name: map.name, detail: "Star system" },
    at: { systemId: id, x, y },
  };
}
export const DEVELOPER_SEARCH_MOST = 200;
/** Every word has to start or be inside the name; an ID finds its one thing. `total` counts what
 * was left out as well. */
export function developerSearch(
  ctx: Context,
  args: { text: string; kinds: string; within: string; limit: number },
) {
  requireDeveloper(ctx, "developer.inspect");
  const text = clean(args.text, 120, "Search text"),
    within = clean(args.within, 160, "ID"),
    kinds = args.kinds.split(",").filter(isDeveloperKind),
    most = Math.min(Math.max(1, args.limit), DEVELOPER_SEARCH_MOST),
    words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = kinds.map((kind) => {
    const first: { row: Row; rank: number; name: string }[] = [];
    let total = 0;
    for (const { row, words: has } of ON_SHELF[kind](ctx.db, within)) {
      const hay = has.toLowerCase(),
        exact = text !== "" && (row.id ?? row.stationId) === text;
      if (!exact && !words.every((w) => hay.includes(w))) continue;
      total++;
      const rank = exact ? 0 : hay.startsWith(words[0] ?? "") ? 1 : 2;
      first.push({ row, rank, name: hay });
    }
    first.sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : 1));
    return {
      kind,
      total,
      found: first.slice(0, most).map(({ row }) => found(ctx.db, kind, row)),
    };
  });
  return JSON.stringify({ groups });
}

// ------------------------------------------------------------------ look around

const LOOK_MOST = 400;
const finite = (...numbers: number[]) => {
  if (!numbers.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e9))
    throw new SenderError("Invalid place");
};
/**
 * What is around a point: ships, stations and people always, bodies and rocks when `still` is
 * asked for, because those hardly move. The nearest come first when there are too many.
 */
export function developerLook(
  ctx: Context,
  args: {
    systemId: string;
    x: number;
    y: number;
    radiusM: number;
    vesselId: string;
    still: boolean;
  },
) {
  requireDeveloper(ctx, "developer.inspect");
  finite(args.x, args.y, args.radiusM);
  const db = ctx.db,
    near = <T extends { x: number; y: number }>(
      rows: Iterable<T>,
      reach = 0,
    ) => {
      const list: { row: T; d: number }[] = [];
      for (const row of rows) {
        const d = Math.hypot(row.x - args.x, row.y - args.y);
        if (d <= args.radiusM + reach) list.push({ row, d });
      }
      list.sort((a, b) => a.d - b.d);
      return list.slice(0, LOOK_MOST).map((v) => v.row);
    };
  function* inSystem<T extends { systemId: string }>(rows: Iterable<T>) {
    for (const row of rows) if (row.systemId === args.systemId) yield row;
  }
  const ships = near(inSystem(allShipMotions<ShipMotionRow>(db))).map((m) => {
    const exterior = publishedShipExterior(db, m.shipId),
      flown = db.gameShipAccess.shipId.find(m.shipId)?.characterId,
      instance = db.constructionInstance.id.find(m.shipId);
    return {
      id: m.shipId,
      name: db.ship.id.find(m.shipId)?.name ?? "",
      of: (flown && db.character.id.find(flown)?.name) || "",
      ...{ x: m.x, y: m.y, vx: m.vx, vy: m.vy },
      ...{ heading: m.heading, omega: m.omega },
      asset: exterior.publishedExteriorAssetId,
      assetRevision: Number(exterior.appearanceRevision),
      revision: Number(instance?.revision ?? 0n),
    };
  });
  // A station is wider than the circle somebody looks at.
  const stations = near(
    db.stationPlanHost.by_system.filter(args.systemId),
    1000,
  ).map((s) => ({
    id: s.stationId,
    name: s.name,
    ...{ x: s.x, y: s.y, heading: s.heading },
    ...{ planId: s.planId, planRevision: s.planRevision },
    ...{ factionId: s.factionId, stage: s.stage, revision: Number(s.revision) },
  }));
  let known: ReturnType<typeof itemDefinitions> | undefined;
  const defs = () => (known ??= itemDefinitions(ctx));
  const people = args.vesselId
    ? [...db.character.by_ship.filter(args.vesselId)]
        .filter((p) => Number.isFinite(p.localX + p.localY))
        .slice(0, LOOK_MOST)
        .map((p) => {
          const { shotSequence, ...look } = bodyPresentation(ctx, p, defs()),
            visit = db.stationVisit.characterId.find(p.id);
          return {
            ...look,
            id: p.id,
            name: p.name,
            localX: p.localX,
            localY: p.localY,
            connected: p.connected,
            sprinting: p.sprinting,
            shotSequence: String(shotSequence),
            deck: visit?.deck ?? 0,
            elevation: visit?.z ?? shipFloorM(db, args.vesselId),
            outside: !!db.evaBody.characterId.find(p.id),
          };
        })
    : [];
  const outside = near(inSystem(db.evaBody.iter())).map((b) => ({
    id: b.characterId,
    name: db.character.id.find(b.characterId)?.name ?? "",
    ...{ x: b.x, y: b.y, vx: b.vx, vy: b.vy },
  }));
  const own = [...db.developerSession.by_owner.filter(ctx.sender)][0],
    safety = own && leftCharacterSafety(ctx, own.characterId);
  return archiveJson({
    visitor: db.stationTester.owner.find(ctx.sender)?.visitor,
    micros: String(ctx.timestamp.microsSinceUnixEpoch),
    tick: String(
      db.worldSystem.id.find(args.systemId)?.lastSimulationTick ?? 0n,
    ),
    left: safety && {
      ...safety,
      fromMicros:
        "fromMicros" in safety && safety.fromMicros !== undefined
          ? String(safety.fromMicros)
          : undefined,
    },
    ships,
    stations,
    people,
    outside,
    ...(args.still && {
      bodies: [...db.systemBody.by_system.filter(args.systemId)].flatMap(
        (b) => {
          const m = db.bodyWorldMotion.bodyId.find(b.id);
          return m
            ? [
                {
                  id: b.id,
                  name: b.name || readableName(b.authoredKey || b.id),
                  ...{ kind: b.kind, appearance: b.appearance, seed: b.seed },
                  ...{ radius: b.radius, height: b.height },
                  ...{ x: m.x, y: m.y, vx: m.vx, vy: m.vy },
                  ...{ heading: m.heading, omega: m.omega },
                },
              ]
            : [];
        },
      ),
      rocks: near(db.fieldAsteroid.by_system.filter(args.systemId)).map(
        (r) => ({
          ...{ id: r.id, x: r.x, y: r.y, height: r.height },
          ...{ radius: r.radius, seed: r.seed },
        }),
      ),
      // The machines of the vessel that is looked at, on every deck.
      lines: args.vesselId
        ? [...db.factoryLine.by_instance.filter(args.vesselId)].flatMap(
            ({ createdMicros: _, ...line }) => {
              const run = db.factoryRun.lineId.find(line.id);
              return run
                ? [
                    {
                      ...line,
                      ...{ stateJson: run.stateJson, stockJson: run.stockJson },
                      savedMicros: String(run.savedMicros),
                    },
                  ]
                : [];
            },
          )
        : [],
    }),
  });
}

/** Height of the floor plates people stand on, as `current_interior_crew` gives it. */
function shipFloorM(db: Db, shipId: string) {
  const [deck] = db.constructionDeck.by_instance.filter(shipId);
  return (deck?.elevation ?? 0) + FLOOR_PLATE_M;
}

/** What the game needs to draw the inside of a vessel. */
export function developerVessel(ctx: Context, args: { id: string }) {
  requireDeveloper(ctx, "developer.inspect");
  const id = clean(args.id, 160, "ID"),
    host = ctx.db.stationPlanHost.stationId.find(id);
  if (host)
    return JSON.stringify({
      station: {
        planId: host.planId,
        planRevision: host.planRevision,
        factionId: host.factionId,
        revision: Number(host.revision),
      },
    });
  const ship = ctx.db.constructionInstance.id.find(id);
  if (!ship) return "{}";
  const furnishing = furnishingState(ctx.db, id);
  return JSON.stringify({
    ship: {
      instanceId: id,
      name: ctx.db.ship.id.find(id)?.name ?? ship.name,
      revision: Number(ship.revision),
      documentJson: ship.documentJson,
      deckId: ship.spawnDeckId,
      floorM: shipFloorM(ctx.db, id),
      furnishingsJson: furnishing.overridesJson,
      furnishingRevision: Number(furnishing.revision),
    },
  });
}

// ------------------------------------------------------------------ inspect

/**
 * Nobody sees these, whatever they may do: sign-ins, connections, rights, and records that repeat
 * whole rows. Every table with a connection in it is left out as well.
 */
const NEVER_SHOWN = new Set([
  "authSession",
  "connectionPresence",
  "retiredIdentity",
  "identityLink",
  "activeCharacterSession",
  "constructionGrant",
  "stationTester",
  "stationFound",
  "developerSession",
  "developerDraft",
  "developerDraftStep",
  "shipOperatorOperation",
  "shipWipeArchive",
]);
export const developerShows = (name: string, table: SchemaTable) =>
  !NEVER_SHOWN.has(name) &&
  !Object.keys(table.columns).some((c) => /connection|token|secret/i.test(c));

/** Columns that name a thing of this kind. */
const NAMED_BY: Record<DeveloperKind, readonly string[]> = {
  ship: ["shipId", "instanceId", "shipAId", "shipBId", "objectId"],
  station: ["stationId", "shipId", "constructionInstanceId", "instanceId"],
  person: [
    ...["characterId", "rootCharacterId", "actorId", "occupantId"],
    ...["pilotId", "observerId", "objectId", "targetId"],
  ],
  item: ["itemId", "parentItemId", "containerId", "rootContainerId"],
  body: ["bodyId", "canonicalBodyId"],
  rock: ["objectId"],
  system: ["systemId", "destinationSystemId"],
};
/** Rows of a whole system are lists of their own. */
const NOT_OF_A_SYSTEM =
  /Asteroid|Motion|Body|Place|Contacts|admission|transit/i;
const isText = (table: SchemaTable, column: string) =>
  (
    table.columns[column] as {
      typeBuilder?: { algebraicType?: { tag?: string } };
    }
  )?.typeBuilder?.algebraicType?.tag === "String";

const ROWS_FIRST = 60;
const ROWS_ALL = 2000;
const TEXT_FIRST = 400;
const TEXT_ALL = 400_000;
/** Rows read without an index for one question. */
const SCAN_MOST = 60_000;
/** Every stored row about one thing. With `table` that table alone, with long texts in full. */
export function developerInspect(
  ctx: Context,
  args: { kind: string; id: string; table: string },
  schemaTables: object,
) {
  requireDeveloper(ctx, "developer.inspect");
  const tables = schemaTables as Tables;
  const { kind } = args,
    id = clean(args.id, 160, "ID"),
    only = args.table;
  if (!isDeveloperKind(kind) || !id) throw new SenderError("Unknown thing");
  if (only && !(only in tables && developerShows(only, tables[only])))
    throw new SenderError("Unknown table");
  let scanned = 0;
  const unread: string[] = [],
    out: { table: string; total: number; rows: unknown[] }[] = [];
  for (const [name, table] of Object.entries(tables)) {
    if (only ? name !== only : !developerShows(name, table)) continue;
    if (kind === "system" && NOT_OF_A_SYSTEM.test(name)) continue;
    const handle = (ctx.db as unknown as Record<string, Handle>)[name];
    const rows = new Set<Row>(),
      seen = new Set<string>();
    const add = (row: Row | null | undefined) => {
      if (!row) return;
      const key = archiveJson(row);
      if (!seen.has(key)) {
        seen.add(key);
        rows.add(row);
      }
    };
    const scan: string[] = [];
    for (const { name: accessor, unique, columns } of table.resolvedIndexes)
      if (
        unique &&
        columns.length === 1 &&
        isText(table, columns[0]) &&
        !NAMED_BY[kind].includes(columns[0])
      )
        add(handle[accessor].find(id));
    for (const column of NAMED_BY[kind]) {
      if (!(column in table.columns) || !isText(table, column)) continue;
      const index = table.resolvedIndexes.find(
        (i) => i.columns.length === 1 && i.columns[0] === column,
      );
      if (index?.unique) add(handle[index.name].find(id));
      else if (index) for (const row of handle[index.name].filter(id)) add(row);
      else scan.push(column);
    }
    if (scan.length)
      for (const row of handle.iter()) {
        if (++scanned > SCAN_MOST) {
          unread.push(name);
          break;
        }
        if (scan.some((column) => row[column] === id)) add(row);
      }
    if (!rows.size) continue;
    const kept = [...rows].slice(0, only ? ROWS_ALL : ROWS_FIRST);
    out.push({
      table: name,
      total: rows.size,
      rows: kept.map((row) =>
        shortened(
          name === "shipWorldMotion"
            ? { ...row, ...shipMotionOf<ShipMotionRow>(ctx.db, id) }
            : row,
          only ? TEXT_ALL : TEXT_FIRST,
        ),
      ),
    });
  }
  return archiveJson({
    micros: String(ctx.timestamp.microsSinceUnixEpoch),
    tables: out,
    unread,
  });
}
const shortened = (row: Row, most: number) =>
  Object.fromEntries(
    Object.entries(row).map(([column, value]) => [
      column,
      typeof value === "string" && value.length > most
        ? { $long: value.slice(0, 200), $length: value.length }
        : value,
    ]),
  );
