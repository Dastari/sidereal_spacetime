/**
 * The one place that knows how ships in sight arrive (#1787).
 * Wiki: Architecture/Specs/Sight, Sensors and Area Keys, "Step 1".
 *
 * The motion and the exhaust of the ships around a player come from two sides: `near_*`, which is
 * worked out for this player, and `area_*`, which takes a pass and is shared by everybody near that
 * cell. `near_*` bring everything until this page says that all its areas have answered, and again as
 * soon as that does not count any more. Here both become one table for motion and one for exhaust. They
 * stand in `connection.db` as `visibleShipMotion` and `visibleShipExhaust` and can do what those tables
 * could, so nobody else has to know. The parts cannot be read from `connection.db`.
 *
 * A fight arrives in the same two ways (area-fights.ts of the server, #2544): missiles, impacts, shots,
 * shield hits and wounds. What an area says of them is shown for ships that are in sight, and within the
 * distance of sight. It names no shooter; `own_ship_ordnance` says which missiles are ours.
 *
 * A view with an argument has no primary key: a ship that moves is deleted and inserted, and at the
 * border of a cell the two come from different subscriptions. The join makes one update of it.
 */
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import type { DbConnection } from "./generated";
import type {
  MissileFlightStatus,
  OrdnanceImpactStatus,
  SharedShipExhaust as ShipExhaustRow,
  SharedShipMotionProjection as ShipMotionRow,
} from "./generated/types";
import {
  createConnectionResources,
  type RetainedSubscription,
} from "./connection-resources";

type Db = DbConnection["db"];
export type Context = Parameters<
  Parameters<Db["visibleShipMotion"]["onInsert"]>[0]
>[0];

type OnRow<R> = (context: Context, row: R) => void;
type OnUpdate<R> = (context: Context, old: R, row: R) => void;
/** A table of the SDK. One without a primary key never updates. */
export interface Source<R> {
  iter(): Iterable<R>;
  onInsert(fn: OnRow<R>): void;
  onDelete(fn: OnRow<R>): void;
  onUpdate?(fn: OnUpdate<R>): void;
  removeOnInsert(fn: OnRow<R>): void;
  removeOnDelete(fn: OnRow<R>): void;
  removeOnUpdate?(fn: OnUpdate<R>): void;
}
/** Listens to a table; the answer ends it. */
function listen<R>(
  source: Source<R>,
  put: OnRow<R>,
  remove: OnRow<R>,
): () => void {
  const update: OnUpdate<R> = (context, _old, row) => put(context, row);
  source.onInsert(put);
  source.onUpdate?.(update);
  source.onDelete(remove);
  return () => {
    source.removeOnInsert(put);
    source.removeOnUpdate?.(update);
    source.removeOnDelete(remove);
  };
}

/** So long a ship that should be in sight stays although no row brings it. */
export const HOLD_MS = 1_000;
/** While the subscription that will bring it has not answered yet. */
export const HOLD_PENDING_MS = 5_000;
/** All passes change at the same time for everybody: each page renews its own at another moment. */
export const RENEW_SPREAD_MS = 60_000;
const RETRY_MS = 5_000;
/** Said that all areas have answered, and the server still brings everything itself: said again. */
const SAY_AGAIN_MS = 4_000;
/** area-passes.ts accepts one changed centre per second per connection. */
const NEXT_CENTRE_MS = 1_000;

const same = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) =>
      same(a[key as keyof typeof a], b[key as keyof typeof b]),
    )
  );
};

/** One table out of two sources. `settle` decides about a ship that has no row left. */
export class JoinedRows<R> {
  private near = new Map<string, R>();
  private area = new Map<string, R[]>();
  readonly shown = new Map<string, R>();
  private inserts = new Set<OnRow<R>>();
  private updates = new Set<OnUpdate<R>>();
  private deletes = new Set<OnRow<R>>();

  constructor(
    private readonly keyOf: (row: R) => string,
    /** Undefined: the one that came last. */
    private readonly newer: ((a: R, b: R) => boolean) | undefined,
    private readonly described: (id: string, row: R) => boolean,
    private readonly changed: (shipId: string, context: Context) => void,
    private readonly lost: (shipId: string, context: Context) => void,
  ) {}

  listen(near: Source<R>, area: Source<R>): (() => void)[] {
    for (const row of near.iter()) this.near.set(this.keyOf(row), row);
    for (const row of area.iter()) this.put(row);
    for (const id of new Set([...this.near.keys(), ...this.area.keys()])) {
      const row = this.best(id);
      if (row) this.shown.set(id, row);
    }
    return [
      listen(
        near,
        (context, row) => {
          this.near.set(this.keyOf(row), row);
          this.changed(this.keyOf(row), context);
        },
        (context, row) => {
          const id = this.keyOf(row);
          this.near.delete(id);
          this.lost(id, context);
        },
      ),
      listen(
        area,
        (context, row) => {
          this.put(row);
          this.changed(this.keyOf(row), context);
        },
        (context, row) => {
          const rows = this.area.get(this.keyOf(row)),
            at = rows?.findIndex((r) => same(r, row)) ?? -1;
          if (!rows || at < 0) return;
          rows.splice(at, 1);
          if (!rows.length) this.area.delete(this.keyOf(row));
          this.lost(this.keyOf(row), context);
        },
      ),
    ];
  }
  private put(row: R) {
    const rows = this.area.get(this.keyOf(row));
    if (rows) rows.push(row);
    else this.area.set(this.keyOf(row), [row]);
  }
  /** The server said by itself that this player sees the ship; an area row needs its description. */
  best(id: string): R | undefined {
    let best = this.near.get(id);
    for (const row of this.area.get(id) ?? [])
      if (
        (!best || !this.newer || this.newer(row, best)) &&
        this.described(id, row)
      )
        best = row;
    return best;
  }
  /** The keys of all rows of the areas and all that are shown, for which `of` says yes. */
  *keys(of: (row: R) => boolean) {
    for (const [id, rows] of this.area) if (rows.some(of)) yield id;
    for (const [id, row] of this.shown) if (of(row)) yield id;
  }
  show(id: string, row: R, context: Context) {
    const old = this.shown.get(id);
    if (old && same(old, row)) return;
    this.shown.set(id, row);
    if (old) for (const fn of [...this.updates]) fn(context, old, row);
    else for (const fn of [...this.inserts]) fn(context, row);
  }
  hide(id: string, context: Context) {
    const old = this.shown.get(id);
    if (!old) return;
    this.shown.delete(id);
    for (const fn of [...this.deletes]) fn(context, old);
  }
  readonly table = {
    iter: () => this.shown.values(),
    [Symbol.iterator]: () => this.shown.values(),
    count: () => BigInt(this.shown.size),

    onInsert: (fn: OnRow<R>) => void this.inserts.add(fn),
    onUpdate: (fn: OnUpdate<R>) => void this.updates.add(fn),
    onDelete: (fn: OnRow<R>) => void this.deletes.add(fn),
    removeOnInsert: (fn: OnRow<R>) => void this.inserts.delete(fn),
    removeOnUpdate: (fn: OnUpdate<R>) => void this.updates.delete(fn),
    removeOnDelete: (fn: OnRow<R>) => void this.deletes.delete(fn),
  };
}

type AreaHandle = { name: string; pass: string; applied: boolean };
type Area = {
  /** Brings rows, or will as soon as it is answered. */
  now: AreaHandle;
  /** The pass of the next period, until it is answered. */
  next?: AreaHandle;
  renewal?: ReturnType<typeof setTimeout>;
  /** What the server gave last. */
  pass: string;
};

const PARTS = [
  "nearShipMotion",
  "nearShipExhaust",
  "nearMissiles",
  "nearOrdnanceImpacts",
  "nearShipShots",
  "nearShieldImpacts",
  "nearShipWounds",
  "areaShipMotion",
  "areaShipExhaust",
  "areaMissiles",
  "areaOrdnanceImpacts",
  "areaShipShots",
  "areaShieldImpacts",
  "areaShipWounds",
] as const;
const sights = new WeakMap<object, ShipSight>();
export type ShipSight = ReturnType<typeof createShipSight>;
type SightConnection = Pick<
  DbConnection,
  "db" | "subscriptionBuilder" | "reducers"
> & {
  isActive?: boolean;
};
/** The joined tables of a connection, made at the first call. */
export function shipSight(connection: SightConnection): ShipSight {
  let sight = sights.get(connection);
  if (!sight) sights.set(connection, (sight = createShipSight(connection)));
  return sight;
}

/** Read only the current personal scanner rows. Never start a subscription
 * or treat an area pass, a radio call or a retained border pose as a scan. */
export function scannerBearings(
  connection: DbConnection,
  characterId: string,
  systemId: string,
  sourceId: string,
) {
  const sight = sights.get(connection);
  if (!connection.isActive || !sight) return [];
  const [actor] = connection.db.ownWorldAdmission.iter();
  if (
    actor?.characterId !== characterId ||
    actor.shipId !== sourceId ||
    actor.systemId !== systemId
  )
    return [];
  const source = sight.currentMotion(sourceId);
  if (source?.systemId !== systemId) return [];
  const hits = [];
  for (const row of connection.db.ownScannerContacts.iter()) {
    if (row.sourceId !== sourceId || row.shipId === sourceId) continue;
    const at = sight.currentMotion(row.shipId);
    if (at?.systemId !== systemId) continue;
    const distance = Math.hypot(at.x - source.x, at.y - source.y);
    if (distance <= SPACE_DISCOVERY_RADIUS_METERS)
      hits.push({
        shipId: row.shipId,
        x: at.x,
        y: at.y,
        hostile: row.hostile || row.atWar,
        distance,
      });
  }
  return hits
    .sort(
      (a, b) =>
        Number(b.hostile) - Number(a.hostile) || a.distance - b.distance,
    )
    .slice(0, 4);
}

function createShipSight(connection: SightConnection) {
  const {
    nearShipMotion,
    nearShipExhaust,
    areaShipMotion,
    areaShipExhaust,
    ownAreaPasses,
    ownWorldAdmission,
    ownShipOrdnance,
    visibleShipDescriptions,
  } = connection.db;
  const parts = connection.db;
  const isOwn = (shipId: string) => {
    for (const own of ownWorldAdmission.iter())
      if (own.shipId === shipId) return true;
    return false;
  };
  const described = (shipId: string) =>
    !!visibleShipDescriptions.shipId.find(shipId) || isOwn(shipId);
  /** For measurements and tests. */
  const stats = {
    /** Ships that lost their row while they should be in sight, and those that got no new one. */
    held: 0,
    heldLongestMs: 0,
    lostAfterHold: 0,
    /** Subscriptions to an area made in all, and open now. */
    opened: 0,
    open: 0,
    /** The server was told that all areas have answered. */
    ready: false,
  };
  const holds = new Map<string, number>();
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  const unsettled = new Map<string, Context>();
  let settling = false;

  /** Rows of one transaction come one after the other: whether a ship is gone shows after the last. */
  const settleLater = (shipId: string, context: Context) => {
    unsettled.set(shipId, context);
    if (settling) return;
    settling = true;
    queueMicrotask(settleAll);
  };
  const changed = (shipId: string, context: Context) => {
    const row = motion.best(shipId);
    if (row) {
      release(shipId);
      motion.show(shipId, row, context);
    }
    const jets = exhaust.best(shipId);
    if (jets) exhaust.show(shipId, jets, context);
    else if (exhaust.shown.has(shipId)) settleLater(shipId, context);
  };
  const motion = new JoinedRows<ShipMotionRow>(
    (row) => row.shipId,
    (a, b) => a.serverTick > b.serverTick,
    described,
    changed,
    settleLater,
  );
  const exhaust = new JoinedRows<ShipExhaustRow>(
    (row) => row.shipId,
    undefined,
    described,
    changed,
    settleLater,
  );
  function settleAll() {
    settling = false;
    const now = [...unsettled];
    unsettled.clear();
    for (const [shipId, context] of now) settle(shipId, context);
    // After the ships, which may be on hold now.
    for (const fight of fights) fight.settle();
  }
  function settle(shipId: string, context: Context) {
    const row = motion.best(shipId),
      jets = exhaust.best(shipId);
    if (row) {
      release(shipId);
      motion.show(shipId, row, context);
    } else if (motion.shown.has(shipId) && !hold(shipId))
      motion.hide(shipId, context);
    if (jets) exhaust.show(shipId, jets, context);
    // An engine that stops is seen at once; one of a ship on hold is only unknown.
    else if (!holds.has(shipId)) exhaust.hide(shipId, context);
    if (holds.has(shipId)) contexts.set(shipId, context);
  }
  const contexts = new Map<string, Context>();
  /** A ship flies into a cell in the same step in which this player gets the pass of it: it leaves the
   * old cell, and the new one has not answered yet. While the server says that it is in sight, it
   * stays where it was for a moment. */
  function hold(shipId: string) {
    if (!described(shipId) || !(ownAreaPasses.count() > 0n)) {
      release(shipId);
      return false;
    }
    const now = Date.now(),
      since = holds.get(shipId);
    if (since === undefined) {
      holds.set(shipId, now);
      stats.held++;
      holdTimer ??= setTimeout(endHolds, HOLD_MS);
      return true;
    }
    if (now - since < (pending() ? HOLD_PENDING_MS : HOLD_MS)) return true;
    stats.lostAfterHold++;
    release(shipId);
    return false;
  }
  function release(shipId: string) {
    const since = holds.get(shipId);
    if (since === undefined) return;
    stats.heldLongestMs = Math.max(stats.heldLongestMs, Date.now() - since);
    holds.delete(shipId);
    const context = contexts.get(shipId);
    contexts.delete(shipId);
    if (context) for (const fight of fights) fight.look(shipId, context);
  }
  function endHolds() {
    holdTimer = undefined;
    for (const [shipId, context] of [...contexts]) settle(shipId, context);
    if (holds.size && !disposed) {
      const oldest = Math.min(...holds.values()),
        left = oldest + HOLD_MS - Date.now();
      holdTimer = setTimeout(endHolds, left > 0 ? left : 100);
    }
  }
  // ---- Fights.
  /** One list of a fight, out of both sides. */
  function fight<R extends { shipId: string }>(
    [near, area]: [Source<R>, Source<R>],
    keyOf: (row: R) => string,
    newer: ((a: R, b: R) => boolean) | undefined,
    seen: (id: string, row: R) => boolean,
    dress: (row: R) => R = (row) => row,
  ) {
    const waiting = new Map<string, Context>();
    const lost = (id: string, context: Context) => {
      waiting.set(id, context);
      if (settling) return;
      settling = true;
      queueMicrotask(settleAll);
    };
    const changed = (id: string, context: Context) => {
      const row = rows.best(id);
      if (row) rows.show(id, dress(row), context);
      else if (rows.shown.has(id)) lost(id, context);
    };
    const rows = new JoinedRows<R>(keyOf, newer, seen, changed, lost);
    removers.push(...rows.listen(near, area));
    fights.push({
      settle() {
        const now = [...waiting];
        waiting.clear();
        for (const [id, context] of now) {
          const row = rows.best(id);
          if (row) rows.show(id, dress(row), context);
          // A ship on hold keeps its wounds and shields as well. Its release looks again.
          else if (!holds.has(rows.shown.get(id)?.shipId ?? ""))
            rows.hide(id, context);
        }
      },
      look(shipId, context) {
        for (const id of rows.keys((row) => !shipId || row.shipId === shipId))
          lost(id, context);
      },
      again: lost,
    });
    return rows;
  }
  const fights: {
    settle(): void;
    /** Whether the rows of this ship, or all, are to be seen may have changed. */
    look(shipId: string | undefined, context: Context): void;
    again(id: string, context: Context): void;
  }[] = [];
  const removers: (() => void)[] = [];
  const inSight = (_id: string, row: { x: number; y: number }) => {
    for (const { shipId } of ownWorldAdmission.iter()) {
      const at = motion.best(shipId);
      if (at)
        return (
          Math.hypot(row.x - at.x, row.y - at.y) <=
          SPACE_DISCOVERY_RADIUS_METERS
        );
    }
    return false;
  };
  const ofShip = (_id: string, { shipId }: { shipId: string }) =>
    described(shipId);
  const withOwner = <R extends { id: string; shipId: string }>(row: R): R => {
    const own = ownShipOrdnance.id.find(row.id);
    return own ? { ...row, shipId: own.shipId } : row;
  };
  const missiles = fight<MissileFlightStatus>(
      [parts.nearMissiles, parts.areaMissiles],
      (row) => row.id,
      (a, b) => a.updatedMicros > b.updatedMicros,
      inSight,
      withOwner,
    ),
    impacts = fight<OrdnanceImpactStatus>(
      [parts.nearOrdnanceImpacts, parts.areaOrdnanceImpacts],
      (row) => row.id,
      undefined,
      inSight,
      withOwner,
    ),
    ordnanceLists = [...fights],
    shots = fight(
      [parts.nearShipShots, parts.areaShipShots],
      (row) => row.key,
      (a, b) => a.activatedMicros > b.activatedMicros,
      ofShip,
    ),
    shields = fight(
      [parts.nearShieldImpacts, parts.areaShieldImpacts],
      (row) => row.key,
      (a, b) => a.activatedMicros > b.activatedMicros,
      ofShip,
    ),
    wounds = fight(
      [parts.nearShipWounds, parts.areaShipWounds],
      (row) => row.shipId,
      undefined,
      ofShip,
    );
  const lookAtShip = (shipId: string, context: unknown) => {
      for (const list of fights) list.look(shipId, context as Context);
    },
    lookAtAll = (context: unknown) => {
      for (const list of fights) list.look(undefined, context as Context);
    },
    lookAtOwner = (context: unknown, { id }: { id: string }) => {
      for (const list of ordnanceLists) list.again(id, context as Context);
    };
  removers.push(
    listen(ownShipOrdnance, lookAtOwner, lookAtOwner),
    listen(ownWorldAdmission, lookAtAll, lookAtAll),
    ...motion.listen(nearShipMotion, areaShipMotion),
    ...exhaust.listen(nearShipExhaust, areaShipExhaust),
    listen(
      visibleShipDescriptions,
      (context, { shipId }) => {
        changed(shipId, context as Context);
        lookAtShip(shipId, context);
      },
      (context, { shipId }) => {
        settleLater(shipId, context as Context);
        lookAtShip(shipId, context);
      },
    ),
  );

  const properties = Object.getOwnPropertyDescriptors(connection.db) as Record<
    string,
    PropertyDescriptor
  >;
  const joined = {
    visibleShipMotion: [motion, "shipId"],
    visibleShipExhaust: [exhaust, "shipId"],
    visibleMissiles: [missiles, "id"],
    visibleOrdnanceImpacts: [impacts, "id"],
    // One list: a shot with its barrel.
    visibleShipMountTraces: [shots, "key"],
    visibleShipBarrels: [shots, "key"],
    visibleShieldImpacts: [shields, "key"],
    visibleShipWounds: [wounds, "shipId"],
  } as const;
  for (const [name, [rows, key]] of Object.entries(joined))
    properties[name] = {
      enumerable: true,
      value: {
        ...rows.table,
        [key]: { find: (id: string) => rows.shown.get(id) ?? null },
      },
    };
  for (const key of PARTS)
    properties[key] = {
      get() {
        throw Error(`${key} is only a part: read the joined visible* table`);
      },
    };
  (connection as { db: unknown }).db = Object.create(null, properties);

  // ---- Passes: which areas are asked for.
  const areas = new Map<string, Area>();
  const leaving = new Set<AreaHandle>();
  const waiting = new Set<AreaHandle>();
  const pending = () => waiting.size > 0;
  let resources: ReturnType<typeof createConnectionResources> | undefined;
  let disposed = false,
    serial = 0,
    syncQueued = false,
    retry: ReturnType<typeof setTimeout> | undefined;

  function open(pass: string): AreaHandle {
    const area: AreaHandle = {
      name: `ship-area-${++serial}`,
      pass,
      applied: false,
    };
    waiting.add(area);
    stats.opened++;
    stats.open++;
    const text = pass.replaceAll("'", "''");
    const raw = connection
      .subscriptionBuilder()
      // The rows of an answer are announced after this call.
      .onApplied(() =>
        queueMicrotask(() => {
          waiting.delete(area);
          area.applied = true;
          resources?.applied(handle);
          dropLeaving();
          sayReady();
        }),
      )
      .onError(() =>
        queueMicrotask(() => {
          waiting.delete(area);
          leaving.delete(area);
          resources?.remove(area.name);
          stats.open--;
          for (const [name, asked] of areas)
            if (asked.next === area) asked.next = undefined;
            else if (asked.now === area) {
              clearTimeout(asked.renewal);
              areas.delete(name);
              takeBack();
            }
          later();
          dropLeaving();
          sayReady();
        }),
      )
      .subscribe([
        `SELECT * FROM area_ship_motion('${text}')`,
        `SELECT * FROM area_ship_exhaust('${text}')`,
        `SELECT * FROM area_missiles('${text}')`,
        `SELECT * FROM area_ordnance_impacts('${text}')`,
        `SELECT * FROM area_ship_shots('${text}')`,
        `SELECT * FROM area_shield_impacts('${text}')`,
        `SELECT * FROM area_ship_wounds('${text}')`,
      ]);
    const handle: RetainedSubscription = {
      isActive: () => raw.isActive(),
      isEnded: () => raw.isEnded(),
      unsubscribe: () => {
        stats.open--;
        raw.unsubscribe();
      },
    };
    resources!.retain(area.name, handle);
    return area;
  }
  function drop(area: AreaHandle) {
    waiting.delete(area);
    resources?.remove(area.name);
  }
  /** New first: what is not needed any more goes when everything that is needed has answered. */
  function dropLeaving() {
    for (const area of areas.values())
      if (area.next?.applied) {
        leaving.add(area.now);
        area.now = area.next;
        area.next = undefined;
      }
    if (pending()) return;
    for (const area of leaving) drop(area);
    leaving.clear();
  }
  /** What the server was told last. It counts there only for the cells next to that middle, so a page
   * that waits too long for a new area gets everything from `near_*` again without a word. */
  let said: { what: string; at: number } | undefined;
  let cooling = false,
    centrePending = false;
  let resume: ReturnType<typeof setTimeout> | undefined;
  function sayReady() {
    if (disposed || !resources || connection.isActive === false) return;
    const passes = [...ownAreaPasses.iter()];
    if (!passes.length) {
      said = undefined;
      stats.ready = false;
      return;
    }
    if (!passes.every(({ area }) => areas.get(area)?.now.applied)) return;
    const cells = passes.map(({ area }) => area.split("/").map(Number)),
      middle = (at: -2 | -1) => {
        const all = cells.map((cell) => cell.at(at)!);
        return BigInt(Math.floor((Math.min(...all) + Math.max(...all)) / 2));
      },
      { since } = passes[0]!,
      [cellX, cellY] = [middle(-2), middle(-1)],
      what = `${since}/${cellX}/${cellY}`,
      now = Date.now();
    // Said again when the server still brings everything itself.
    if (
      said?.what === what &&
      (now - said.at < SAY_AGAIN_MS || !nearShipMotion.count())
    )
      return;
    if (cooling) {
      centrePending = true;
      return;
    }
    said = { what, at: now };
    // Start the interval at the answer, so even a delayed request cannot bunch
    // up with the next one. Re-read the current passes instead of queuing cells.
    cooling = true;
    void say({ since, cellX, cellY }).then(() => {
      if (disposed) return;
      resume = setTimeout(() => {
        cooling = false;
        if (centrePending) {
          centrePending = false;
          sayReady();
        }
      }, NEXT_CENTRE_MS);
    });
  }
  /** One of the areas ended: the server brings everything again until all have answered. */
  function takeBack() {
    if (!said) return;
    said = undefined;
    void say({ since: 0n, cellX: 0n, cellY: 0n });
  }
  function say(what: { since: bigint; cellX: bigint; cellY: bigint }) {
    stats.ready = what.since !== 0n;
    const announcement = said;
    return connection.reducers.sayAreasReady(what).catch(() => {
      if (disposed || said !== announcement) return;
      // Not heard, too often, or not the areas of now.
      said = undefined;
      stats.ready = false;
      later();
    });
  }
  function renew(name: string) {
    const area = areas.get(name);
    if (!area || disposed) return;
    clearTimeout(area.renewal);
    area.renewal = undefined;
    // Without a connection the pass may be older still by the time there is one.
    if (connection.isActive === false) return later();
    if ((area.next ?? area.now).pass === area.pass) return;
    if (area.next) leaving.add(area.next);
    area.next = open(area.pass);
  }
  function later() {
    if (disposed) return;
    retry ??= setTimeout(() => {
      retry = undefined;
      syncAreas();
    }, RETRY_MS);
  }
  function syncAreas() {
    syncQueued = false;
    if (disposed || !resources) return;
    if (connection.isActive === false) return later();
    const wanted = new Map(
      [...ownAreaPasses.iter()].map(({ area, pass }) => [area, pass]),
    );
    for (const [name, pass] of wanted) {
      const area = areas.get(name);
      if (!area) areas.set(name, { pass, now: open(pass) });
      else if (area.pass !== pass) {
        const late = area.renewal !== undefined;
        area.pass = pass;
        // Two periods on: the pass in use ends now.
        if (late) renew(name);
        else
          area.renewal = setTimeout(
            () => renew(name),
            Math.random() * RENEW_SPREAD_MS,
          );
      }
    }
    for (const [name, area] of areas)
      if (!wanted.has(name)) {
        clearTimeout(area.renewal);
        areas.delete(name);
        leaving.add(area.now);
        if (area.next) leaving.add(area.next);
      }
    // Without any pass everything in sight comes from `near_*`, in the same transaction.
    if (!wanted.size) {
      for (const area of leaving) drop(area);
      leaving.clear();
      for (const [shipId, context] of [...contexts]) settle(shipId, context);
    } else dropLeaving();
    sayReady();
  }
  const passesChanged = () => {
    if (syncQueued) return;
    syncQueued = true;
    queueMicrotask(syncAreas);
  };

  /** What this page said does not count any more, for example after a lost connection. */
  const nearAgain = (_context: unknown, { shipId }: ShipMotionRow) => {
    if (!said || !isOwn(shipId)) return;
    // Just said: the server may not have heard it yet.
    if (Date.now() - said.at < 1_000) return later();
    said = undefined;
    stats.ready = false;
    passesChanged();
  };

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const remove of removers) remove();
    clearTimeout(holdTimer);
    clearTimeout(retry);
    clearTimeout(resume);
    for (const { renewal } of areas.values()) clearTimeout(renewal);
    areas.clear();
    leaving.clear();
    waiting.clear();
  }
  return {
    stats,
    currentMotion: (id: string) => (disposed ? undefined : motion.best(id)),
    /** Once this socket is admitted. The motion part of `near_*` is asked for by world-subscriptions.ts,
     * the areas as the server gives passes for them. `kept` releases them all. */
    start(kept: ReturnType<typeof createConnectionResources>) {
      if (resources || disposed) return;
      resources = kept;
      kept.listen(dispose);
      nearShipMotion.onInsert(nearAgain);
      removers.push(listen(ownAreaPasses, passesChanged, passesChanged), () =>
        nearShipMotion.removeOnInsert(nearAgain),
      );
      const near = connection
        .subscriptionBuilder()
        .onApplied(() => queueMicrotask(() => void kept.applied(near)))
        .onError(() => {})
        .subscribe([
          "SELECT * FROM near_ship_exhaust",
          "SELECT * FROM near_missiles",
          "SELECT * FROM near_ordnance_impacts",
          "SELECT * FROM near_ship_shots",
          "SELECT * FROM near_shield_impacts",
          "SELECT * FROM near_ship_wounds",
          "SELECT * FROM own_ship_ordnance",
          "SELECT * FROM own_area_passes",
        ]);
      kept.retain("ship-sight", near);
      passesChanged();
    },
  };
}
