/**
 * All stored rows of one vessel: taken out into the archive, and put back from it (#876). Undo rests
 * on this, so a row comes back exactly as it was, with every ID.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { Identity } from "spacetimedb";
import type world from "./index";
import { archiveRow } from "./ship-operator";
import { settleShipMotion } from "./ship-motion";
import { dropCompactShown, settleShip } from "./ship-running";
import { notePartRow } from "./ship-parts-kept";
import { WIPED_SHIP_TABLES } from "./ship-wipe";
import { changeRowOf } from "./station-sight-changes";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
export type Row = Record<string, unknown>;
interface Handle {
  iter(): Iterable<Row>;
  insert(row: Row): unknown;
  delete(row: Row): boolean;
}
interface ColumnType {
  readonly tag?: string;
  readonly value?: {
    readonly elements?: readonly { readonly name?: string }[];
  };
}
/** As much of the module's schema as is needed here. */
export type SchemaTables = Readonly<
  Record<
    string,
    {
      readonly columns: Readonly<Record<string, unknown>>;
      readonly resolvedIndexes: readonly {
        readonly unique: boolean;
        readonly columns: readonly string[];
      }[];
    }
  >
>;
const handleOf = (db: Db, table: string) =>
  (db as unknown as Record<string, Handle | undefined>)[table];
const typeOf = (schema: SchemaTables, table: string, column: string) =>
  (
    schema[table]?.columns[column] as {
      typeBuilder?: { algebraicType?: ColumnType };
    }
  )?.typeBuilder?.algebraicType;

/** Columns that name a vessel or something installed on it. */
const KEYS = [
  ...["id", "shipId", "instanceId", "deckId"],
  ...["objectId", "stationId", "bodyId"],
];
const RECEIPTS = new Set(["shipOperatorOperation", "shipWipeArchive"]);
/** State of one ship that a wipe of all ships leaves to run out by itself. */
export const SHIP_STATE_TABLES = [
  "constructionFlightConsumption",
  "interactionObjectPin",
  "juryRig",
  "shieldSector",
  "shipAmmoTest",
  "shipDisruption",
  "shipMountActivation",
  "shipMountSlot",
  "shipPropellant",
  "shipServiceFeedthrough",
  "shipServiceGraphState",
  "shipServiceRoute",
  "shipWeaponCycle",
] as const satisfies readonly (keyof Db)[];
/** The same, but of a moment, and some name a connection: gone without a copy. */
export const MOMENTARY = [
  "engineVent",
  "placedGear",
  "airCache",
  "skillPact",
  "gunOvercharge",
  "emergencyPower",
  "fieldWork",
  "shipWake",
  "pushedPart",
  "shieldFocus",
  "shieldImpact",
  "shieldImpactDue",
  "shipAfterburner",
  "shipDefense",
  "shipLastShot",
  "shipLoadedTubes",
  "shipMissileLock",
  "shipMountTrace",
  "shipTraceTold",
  "shipBarrelTold",
  "shipRailCharge",
] as const satisfies readonly (keyof Db)[];
/** Where the captain is and what they press. */
const OF_CAPTAIN = [
  "constructionLocation",
  "constructionPilotSeat",
  "couchSeat",
  "input",
  "worldAdmission",
] as const satisfies readonly (keyof Db)[];
const ROWS_MOST = 200_000;
type Taken = Map<string, Row[]>;
function gather(db: Db, tables: Iterable<string>, mine: (row: Row) => boolean) {
  const taken: Taken = new Map();
  let read = 0;
  for (const table of tables) {
    const rows: Row[] = [];
    for (const row of handleOf(db, table)?.iter() ?? []) {
      if (++read > ROWS_MOST) throw new SenderError("Too much to look through");
      if (mine(row)) rows.push(row);
    }
    if (rows.length) taken.set(table, rows);
  }
  return taken;
}

const namesOf = (db: Db, shipId: string) => {
  const own = new Set<unknown>([
    shipId,
    db.station.shipId.find(shipId)?.id,
    ...[...db.constructionDeck.by_instance.filter(shipId)].map(({ id }) => id),
    ...[...db.interactionObject.iter()]
      .filter((o) => o.shipId === shipId)
      .map(({ id }) => id),
  ]);
  own.delete(undefined);
  return (row: Row) => KEYS.some((k) => own.has(row[k]));
};
/** Only the state that `ship-replace.ts` does not take along. */
export const shipStateRows = ({ db }: Context, shipId: string) =>
  gather(db, SHIP_STATE_TABLES, namesOf(db, shipId));
/** Everything that belongs to a ship: its parts, its state, and what lies in its own storage. */
export function shipRows({ db }: Context, shipId: string, captainId?: string) {
  // Its small motion and running rows name no ship, so the search below would leave them.
  settleShip(db, shipId);
  dropCompactShown(db, shipId);
  settleShipMotion(db, shipId);
  const mine = namesOf(db, shipId);
  const rows = gather(
    db,
    ["stationBerthClaim", ...WIPED_SHIP_TABLES, ...SHIP_STATE_TABLES],
    mine,
  );
  if (captainId)
    for (const table of OF_CAPTAIN) {
      const own = gather(db, [table], (r) => r.characterId === captainId);
      for (const [name, list] of own) rows.set(name, list);
    }
  const scopes = [...db.inventoryContainerScope.iter()].filter(
      (s) => s.instanceId === shipId && s.rootKind === "instance",
    ),
    boxes = new Set<unknown>(scopes.map((s) => s.containerId)),
    roots = new Set<unknown>(scopes.map((s) => s.rootContainerId)),
    items = new Set<unknown>(
      [...db.inventoryItemMembership.iter()]
        .filter((m) => roots.has(m.rootContainerId))
        .map((m) => m.itemId),
    );
  for (const box of db.inventoryContainer.iter())
    if (box.shipId === shipId && !boxes.has(box.id) && !box.characterId)
      throw new SenderError("Something aboard belongs to no storage");
  if (boxes.size)
    for (const [tables, column, set] of [
      [["inventoryContainer"], "id", boxes],
      [["inventoryItem"], "id", items],
      [
        [
          "inventoryContainerScope",
          "inventoryContainerSlotPolicy",
          "storageBinding",
        ],
        "containerId",
        boxes,
      ],
      [
        [
          "inventoryItemMembership",
          "inventoryHotbar",
          "weaponEnergy",
          "inventoryItemPin",
        ],
        "itemId",
        items,
      ],
    ] as const)
      for (const [table, found] of gather(db, tables, (r) =>
        set.has(r[column]),
      ))
        rows.set(table, found);
  return { rows, items: items.size };
}
/** Everything that names a station. */
export function stationRows(
  ctx: Context,
  schema: SchemaTables,
  stationId: string,
) {
  const tables = Object.keys(schema).filter(
    (name) =>
      !RECEIPTS.has(name) &&
      ["stationId", "shipId", "instanceId"].some(
        (c) => typeOf(schema, name, c)?.tag === "String",
      ),
  );
  return gather(
    ctx.db,
    tables,
    (row) =>
      row.stationId === stationId ||
      row.shipId === stationId ||
      row.instanceId === stationId,
  );
}
export function forgetMoments({ db }: Context, shipId: string) {
  for (const [table, rows] of gather(db, MOMENTARY, (r) => r.shipId === shipId))
    for (const row of rows) handleOf(db, table)!.delete(row);
}
/** Out of the world for good: a ship that the server itself brought in. */
export function deleteRows(ctx: Context, rows: Taken) {
  for (const [table, list] of rows)
    for (const row of list) removeRow(ctx, table, row);
}
const removeRow = ({ db }: Context, table: string, row: Row) =>
  changeRowOf(db, table, row, () => handleOf(db, table)!.delete(row));
/** Out of the world and into the archive of this operation. */
export function takeRows(
  ctx: Context,
  operationId: string,
  rows: Taken,
  first = 0,
) {
  const next = { next: first };
  for (const [table, list] of rows)
    for (const row of list) {
      archiveRow(ctx.db, operationId, next, table, "deleted", row);
      removeRow(ctx, table, row);
    }
}

/** A value of an archived row as the table wants it. */
function revived(value: unknown, type: ColumnType | undefined): unknown {
  // JSON has no word for "not a number".
  if (value === null)
    return type?.tag === "F64" || type?.tag === "F32" ? NaN : undefined;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => revived(v, undefined));
  const tagged = value as {
    $bigint?: string;
    $identity?: string;
    $bytes?: string;
  };
  if (tagged.$bigint !== undefined) return BigInt(tagged.$bigint);
  if (tagged.$identity !== undefined) {
    if (type && type.value?.elements?.[0]?.name !== "__identity__")
      throw new SenderError("A connection cannot be brought back");
    return new Identity(tagged.$identity);
  }
  if (tagged.$bytes !== undefined)
    return Uint8Array.from(tagged.$bytes.match(/../g) ?? [], (b) =>
      parseInt(b, 16),
    );
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, revived(v, undefined)]),
  );
}
export function archivedRows(
  ctx: Context,
  schema: SchemaTables,
  operationId: string,
  action: "deleted" | "updated" = "deleted",
): { table: string; row: Row }[] {
  return [...ctx.db.shipWipeArchive.by_operation.filter(operationId)]
    .filter((r) => r.action === action)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map(({ tableName: table, rowJson }) => ({
      table,
      row: Object.fromEntries(
        Object.entries(JSON.parse(rowJson) as Row).map(([column, value]) => [
          column,
          revived(value, typeOf(schema, table, column)),
        ]),
      ),
    }));
}
/** Back into the world. A row that is there again, or an ID used by something else, stops all of it. */
export function putRows(ctx: Context, rows: { table: string; row: Row }[]) {
  for (const { table, row } of rows) {
    const handle = handleOf(ctx.db, table);
    if (!handle) throw new SenderError("The game has changed since then");
    notePartRow(ctx.db, table, row);
    try {
      changeRowOf(ctx.db, table, row, () => handle.insert(row));
    } catch {
      throw new SenderError(
        "Something new is in its place, so it cannot come back",
      );
    }
  }
}
