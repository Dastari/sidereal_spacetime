import { openGaps } from "./surface-damage-tables";
/**
 * What opens or shuts a way that people on a station see through (#1882). Views read only the
 * remembered row of a person (`station_sight`), so whatever changes sight must renew those rows in
 * the same transaction. All rows that do so are written here or inside `changeSight`: doors, lifts,
 * hatches and the claims of ships at berths. `station-sight-changes.test.ts` finds a writer that is not.
 *
 * Machines, scanner gates and locks are not here: they stop people, not eyes. A door without power
 * shuts in the world step, by its own row.
 */
import { berthHoldsShip } from "@sidereal/sim/station-docking";
import { stationDoorOpen } from "@sidereal/sim/station-door";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { stationWaysOf } from "@sidereal/sim/station-ways-passages";
import { stationDoorOfRow } from "@sidereal/sim/station-ways-client";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  ALL_HANGARS,
  stationPeople,
  stationStructureOf,
} from "./station-visit";
import { syncStationSight } from "./station-ways";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type ReadDb = ViewCtx<InferSchema<typeof world>>["db"];
type Claim = NonNullable<ReturnType<Db["stationBerthClaim"]["shipId"]["find"]>>;
type Hatch = NonNullable<ReturnType<Db["stationHatch"]["key"]["find"]>>;
/** Tables may be missing in the small databases of older tests. */
type SightDb = Partial<Db>;

/** This ship is at a berth with a hatch, so that hatch is the ship's now. */
const heldBerth = ({ kind, phase }: Claim) =>
  kind !== "cargo" && kind !== "pad" && berthHoldsShip(phase);
const openTube = (claim: Claim) =>
  heldBerth(claim) &&
  claim.kind !== "bay" &&
  claim.phase === "docked" &&
  claim.collarOut;

/** The doors and hatches people see through now: those of `stationPassages`, without what is only
 * for feet. */
export function openForSight(
  db: Partial<
    Pick<
      ReadDb,
      | "stationDoorState"
      | "stationBerthClaim"
      | "stationHatch"
      | "surfaceDamage"
    >
  >,
  stationId: string,
  station: CompiledStation,
): ReadonlySet<string> {
  const open = new Set<string>(),
    held = new Set<string>(),
    { doorways } = stationWaysOf(station);
  for (const row of db.stationDoorState?.by_station.filter(stationId) ?? [])
    if (stationDoorOpen(stationDoorOfRow(row)))
      // Either side of an airlock counts as its plan door.
      open.add(doorways.get(row.wayId)?.door.id ?? row.wayId);
  for (const claim of db.stationBerthClaim?.by_station?.filter(stationId) ??
    []) {
    if (heldBerth(claim)) held.add(claim.berthId);
    if (openTube(claim)) open.add(claim.berthId);
  }
  for (const row of db.stationHatch?.by_station.filter(stationId) ?? [])
    if (row.phase === "open" && !held.has(row.berthId)) open.add(row.berthId);
  for (const gap of openGaps(db, stationId)) {
    // Station sight caches and earshot use the opening id. The portal rule also needs
    // to distinguish a broken pane from an ordinary glazed door.
    open.add(gap.edgeId);
    open.add("pane:" + gap.edgeId);
  }
  return open;
}

const doorDecks = new WeakMap<CompiledStation, ReadonlyMap<string, number>>();
function decksOf(station: CompiledStation) {
  let decks = doorDecks.get(station);
  if (!decks) {
    decks = new Map(
      [...station.decks].flatMap(([deck, { openings }]) =>
        openings.map(({ id }) => [id, deck] as const),
      ),
    );
    doorDecks.set(station, decks);
  }
  return decks;
}

/** What everybody here sees, and where they are seen, is worked out anew. */
export function renewStationSights(
  db: SightDb,
  stationId: string,
  touches: (person: { deck: number; linkId: string }) => boolean = () => true,
) {
  const station = stationStructureOf({ db: db as Db }, stationId);
  if (!db.stationSight || !station) return;
  let doors: ReadonlySet<string> | undefined;
  for (const { body, visit } of stationPeople(
    { db: db as Db },
    stationId,
    ALL_HANGARS,
  ))
    if (touches(visit))
      syncStationSight(
        db,
        body,
        (doors ??= openForSight(db, stationId, station)),
      );
}

/** Make a change to doors, lifts, hatches or claims of one station. Before this returns, the rows of
 * the people whom it can touch are right again. */
export function changeSight<T>(
  db: SightDb,
  stationId: string,
  change: () => T,
  /** Lifts that this changes. */
  lifts: ReadonlySet<string> = new Set(),
): T {
  const station =
    db.stationSight && stationStructureOf({ db: db as Db }, stationId);
  if (!station) return change();
  const before = openForSight(db, stationId, station),
    result = change(),
    after = openForSight(db, stationId, station),
    decks = decksOf(station),
    // A door of an unknown deck is on all of them.
    at = new Set(
      [...before, ...after]
        .filter((id) => before.has(id) !== after.has(id))
        .map((id) => decks.get(id)),
    );
  if (at.size || lifts.size)
    renewStationSights(
      db,
      stationId,
      ({ deck, linkId }) =>
        lifts.has(linkId) ||
        at.has(undefined) ||
        at.has(deck) ||
        // From a stair they look at both decks.
        (at.size > 0 && !!linkId),
    );
  return result;
}

/** What of a claim changes sight. Ships in flight to a berth change nothing. */
const claimSight = (claim: Claim | undefined) =>
  claim && heldBerth(claim)
    ? `${claim.stationId}/${claim.berthId}/${openTube(claim)}`
    : "";
/** The one way to write the claim of a ship. */
export function saveBerthClaim(db: SightDb, row: Claim) {
  const table = db.stationBerthClaim!,
    old = table.shipId.find(row.shipId) ?? undefined,
    write = () => (old ? table.shipId.update(row) : table.insert(row));
  if (claimSight(old) === claimSight(row)) return write();
  return old && old.stationId !== row.stationId
    ? changeSight(db, old.stationId, () =>
        changeSight(db, row.stationId, write),
      )
    : changeSight(db, row.stationId, write);
}
export function dropBerthClaim(db: SightDb, shipId: string) {
  const table = db.stationBerthClaim!,
    old = table.shipId.find(shipId),
    write = () => table.shipId.delete(shipId);
  return old && claimSight(old)
    ? changeSight(db, old.stationId, write)
    : write();
}
/** The one way to write a hatch. */
export function saveHatch(db: SightDb, row: Hatch) {
  const table = db.stationHatch!,
    old = table.key.find(row.key),
    write = () => (old ? table.key.update(row) : table.insert(row));
  return (old?.phase === "open") === (row.phase === "open")
    ? write()
    : changeSight(db, row.stationId, write);
}
export function dropHatch(db: SightDb, { key, stationId }: Hatch) {
  return changeSight(db, stationId, () => db.stationHatch!.key.delete(key));
}

const SIGHT_TABLES = new Set([
  "stationDoorState",
  "stationLiftState",
  "stationBerthClaim",
  "stationHatch",
]);
/** For operators' tools that move rows by the name of their table. */
export function changeRowOf<T>(
  db: SightDb,
  table: string,
  row: Record<string, unknown>,
  change: () => T,
): T {
  return SIGHT_TABLES.has(table)
    ? changeSight(
        db,
        String(row.stationId),
        change,
        new Set(table === "stationLiftState" ? [String(row.liftId)] : []),
      )
    : change();
}

/** Called only after the last visitor and ship have left a retired wing. */
export function retireStationPassages(db: Db, stationId: string) {
  const lifts = [...db.stationLiftState.by_station.filter(stationId)];
  changeSight(
    db,
    stationId,
    () => {
      for (const row of [...db.stationDoorState.by_station.filter(stationId)])
        db.stationDoorState.id.delete(row.id);
      for (const row of lifts) db.stationLiftState.id.delete(row.id);
    },
    new Set(lifts.map((l) => l.liftId)),
  );
}
