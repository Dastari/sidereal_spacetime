/**
 * Area passes: players aboard ships in space share the work of seeing the ships around them (#1787).
 * Wiki: Architecture/Specs/Sight, Sensors and Area Keys, "Step 1".
 *
 * A pass is a text that names system, cell and period, signed with the lasting secret of this server.
 * `own_area_passes` gives each player those of the cells that can come within 400 m of the cell their
 * ship is in. `area_ship_motion` and `area_ship_exhaust` take one pass and answer with the ships of
 * that cell: worked out once for everybody who shows the same pass.
 *
 * The shared views do not know who asks. So no row of theirs may say anything about a reader, and
 * nothing that somebody 400 m away in a ship may not know.
 */
import { SenderError, t } from "spacetimedb/server";
import type {
  AnonymousViewCtx,
  Infer,
  InferSchema,
  ReducerCtx,
  ViewCtx,
} from "spacetimedb/server";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  SPACE_DISCOVERY_RADIUS_METERS,
  type SpatialCell,
} from "@sidereal/sim/spatial-cells";
import type { areaReady as areaReadyRow } from "./area-pass-tables";
import type world from "./index";
import { lastingSecret } from "./lasting-secret";
import {
  AREA_CELL_M,
  areaCellOf,
  clearShipAreas,
  endNoPass,
  saveShipAreas,
} from "./ship-area";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import * as sharedViews from "./shared-world-views";
import { shownExhaust } from "./shown-figures";
import { leaveOutQueryBuilder } from "./view-query-builder";
import { beginViewRun } from "./view-run";
import { STEP_MICROS, stepStarts } from "./world-clock";

type Schema = InferSchema<typeof world>;
type Context = ReducerCtx<Schema>;
type View = Pick<ViewCtx<Schema>, "db" | "sender">;
type SharedView = Pick<AnonymousViewCtx<Schema>, "db">;
type Db = View["db"] | SharedView["db"];

/** A pass counts in the period it was made in and in the next one. */
const PERIOD_MICROS = 600_000_000n;
const periodOf = (micros: bigint) => micros / PERIOD_MICROS;

// Writing one common period woke every shared view, including empty cells (#2952).
// A 5×5 neighbourhood touches just four 4×4 blocks. Neighbouring blocks renew
// at different seconds, but everyone asking about one cell gets the same pass.
const SECOND = 1_000_000n;
const CLOCKS = 64;
function cellPeriod(db: Db, x: bigint, y: bigint, initial: bigint) {
  const block = 17n * (x >> 2n) + 29n * (y >> 2n);
  const id = 1 + Number(BigInt.asUintN(6, block));
  // On a live upgrade the old switch still governs until the first step.
  return db.areaPassSwitch.id.find(id)?.period ?? initial;
}

function advancePeriods(db: Context["db"], micros: bigint, seed: boolean) {
  if (!seed && !stepStarts(micros, SECOND)) return;
  for (let id = 1; id <= CLOCKS; id++) {
    // Earlier only. An issued pass never outlives its old expiry, and a
    // newly issued one still lasts at most two ten-minute periods.
    const lead = BigInt(id - 1) * SECOND;
    if (!seed && !stepStarts(micros, PERIOD_MICROS, -lead)) continue;
    const row = { id, on: true, period: periodOf(micros + lead) };
    const old = db.areaPassSwitch.id.find(id);
    if (!old) db.areaPassSwitch.insert(row);
    else if (row.period > old.period) db.areaPassSwitch.id.update(row);
  }
}

/** At every world step: advance due clocks, and check who gets passes again. */
export function stepAreaPasses(ctx: Pick<Context, "db" | "timestamp">) {
  const now = ctx.db.areaPassSwitch.id.find(0),
    micros = ctx.timestamp.microsSinceUnixEpoch;
  if (!now?.on) return;
  advancePeriods(ctx.db, micros, !ctx.db.areaPassSwitch.id.find(1));
  if (stepStarts(micros, 250_000n)) endNoPass(ctx.db, micros / STEP_MICROS);
}
/** Operator only: turns the passes on or off while the game runs. */
export function setAreaPasses(
  ctx: Context,
  args: { operationId: string; on: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-area-passes",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  if (args.on && !db.lastingSecretRow.id.find(0))
    throw new SenderError(
      "This world has no secret yet: it gets one at the first step with somebody in the game",
    );
  const micros = ctx.timestamp.microsSinceUnixEpoch,
    row = { id: 0, on: args.on, period: periodOf(micros) };
  if (db.areaPassSwitch.id.find(0)) db.areaPassSwitch.id.update(row);
  else db.areaPassSwitch.insert(row);
  // Every ship has its cell before the first pass is given, and nothing old is left for the next time.
  if (args.on) {
    advancePeriods(db, micros, true);
    saveShipAreas(db);
  } else clearShipAreas(db);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(row),
    createdMicros: micros,
  });
}

/** Signatures already worked out, for one secret. */
const signatures = new Map<string, string>();
let signedWith = "";
const MAX_SIGNATURES = 8192;
function signatureOf(db: Db, area: string): string | undefined {
  const secret = db.lastingSecretRow.id.find(0)?.value;
  if (!secret) return undefined;
  if (signedWith !== secret) {
    signatures.clear();
    signedWith = secret;
  }
  const bytes = signatures.has(area)
    ? undefined
    : lastingSecret(db, "area-pass", area);
  return bytes ? bytesToHex(bytes) : signatures.get(area);
}
function remember(area: string, signature: string) {
  if (signatures.has(area)) return;
  if (signatures.size >= MAX_SIGNATURES) signatures.clear();
  signatures.set(area, signature);
}

export type AreaCell = { systemId: string; cellX: bigint; cellY: bigint };
const PASS =
  /^(([^/]{1,64})\/(-?\d{1,10})\/(-?\d{1,10})\/(\d{1,12}))\/([0-9a-f]{64})$/;
/** Which cell a pass opens. Undefined for anything this server did not sign, or too long ago. */
function cellOf(db: Db, pass: string): AreaCell | undefined {
  const now = db.areaPassSwitch.id.find(0);
  if (!now?.on) return undefined;
  const parts = PASS.exec(pass);
  if (!parts) return undefined;
  const [, area, systemId, x, y, period, signature] = parts as unknown as [
    ...[string, string, string, string, string, string, string],
  ];
  const cellX = BigInt(x),
    cellY = BigInt(y);
  const age = cellPeriod(db, cellX, cellY, now.period) - BigInt(period);
  if (age !== 0n && age !== 1n) return undefined;
  if (signatureOf(db, area) !== signature) return undefined;
  // Only good ones are kept, so that nobody can push them out with made-up passes.
  remember(area, signature);
  return { systemId, cellX, cellY };
}

/** The cells from which something can be within sight of any point of the middle one. */
export const AREA_NEIGHBOURS: readonly SpatialCell[] = (() => {
  const reach = Math.ceil(SPACE_DISCOVERY_RADIUS_METERS / AREA_CELL_M),
    gap = (cells: number) => Math.max(0, Math.abs(cells) - 1) * AREA_CELL_M,
    cells: SpatialCell[] = [];
  for (let cellY = -reach; cellY <= reach; cellY++)
    for (let cellX = -reach; cellX <= reach; cellX++)
      if (Math.hypot(gap(cellX), gap(cellY)) < SPACE_DISCOVERY_RADIUS_METERS)
        cells.push({ cellX, cellY });
  return cells;
})();

/** Where somebody who gets passes is. Undefined for everybody else: in a suit, in a station, down in a
 * hangar, in supercruise, without a game session, or while passes are off. */
function readerOf({ db, sender }: View) {
  const now = db.areaPassSwitch.id.find(0);
  if (!now?.on || !db.lastingSecretRow.id.find(0)) return undefined;
  const admitted = sharedViews.ownWorldAdmission({ db, sender })[0];
  if (
    !admitted ||
    db.evaBody.characterId.find(admitted.characterId) ||
    db.stationVisit.characterId.find(admitted.characterId)
  )
    return undefined;
  const area = db.shipArea.shipId.find(admitted.shipId);
  return area?.systemId === admitted.systemId && !area.noPassUntilTick
    ? {
        ...{ area, period: now.period, characterId: admitted.characterId },
        admission: admitted.revision,
      }
    : undefined;
}
type Reader = NonNullable<ReturnType<typeof readerOf>>;
type Said = Infer<typeof areaReadyRow.rowType>;
/** Somebody may say it at most this often. The first time in a while always counts at once. */
const SAY_MICROS = 1_000_000n;
const near = (a: bigint, b: bigint) => a - b >= -1n && a - b <= 1n;
/** Whether it was said about the passes this person has now. The areas reach two cells to each side, so
 * next to their middle the ship and all cells around it are in areas that have answered. */
const saidNow = (
  said: Pick<Said, "since" | "cellX" | "cellY">,
  { area }: Reader,
) =>
  said.since === area.since &&
  near(said.cellX, area.cellX) &&
  near(said.cellY, area.cellY);
/**
 * A page says that all its areas have answered: which ones, or `since` 0 if one of them ended.
 * Without it `near_*` bring everything as before. A page that says it wrongly gets less, never more, and
 * nobody else notices. It is written only when it changes, and at most once in a second.
 */
export function sayAreasReady(
  ctx: Context,
  args: { since: bigint; cellX: bigint; cellY: bigint },
) {
  const { areaReady } = ctx.db,
    { since, cellX, cellY } = args,
    connectionId = ctx.connectionId!.toHexString(),
    now = ctx.timestamp.microsSinceUnixEpoch,
    old = areaReady.connectionId.find(connectionId);
  if (!since) {
    if (old?.since) areaReady.connectionId.update({ ...old, since });
    return;
  }
  const reader = readerOf(ctx as unknown as View);
  if (!reader || !saidNow(args, reader))
    throw new SenderError("These are not the areas around your ship");
  const { characterId, admission } = reader,
    { shipId } = reader.area,
    row = { connectionId, characterId, shipId, admission, since, cellX, cellY };
  if (
    old &&
    Object.entries(row).every(([key, v]) => old[key as keyof Said] === v)
  )
    return;
  if (old && now - old.saidMicros < SAY_MICROS)
    throw new SenderError("Said too often");
  if (old) areaReady.connectionId.update({ ...row, saidMicros: now });
  else areaReady.insert({ ...row, saidMicros: now });
}
/** Every page this person has open gets all ships by its passes. */
function readyWith({ db, sender }: View, reader: Reader) {
  let any = false;
  for (const { game, connectionId } of db.authSession.by_owner.filter(sender)) {
    if (!game) continue;
    const said = db.areaReady.connectionId.find(connectionId);
    if (
      !said ||
      !saidNow(said, reader) ||
      said.shipId !== reader.area.shipId ||
      said.characterId !== reader.characterId ||
      said.admission !== reader.admission
    )
      return false;
    any = true;
  }
  return any;
}
export const areaPassProjection = t.row("OwnAreaPass", {
  pass: t.string().primaryKey(),
  /** The cell it opens. A new period brings another pass for the same area. */
  area: t.string(),
  /** For `say_areas_ready`. Another value: all of it began anew. */
  since: t.u64(),
});
/** Reads no position: it runs again when the ship comes into another cell or a new period begins. */
export function ownAreaPasses(ctx: View) {
  const reader = readerOf(ctx);
  if (!reader) return [];
  const { systemId, cellX, cellY, since } = reader.area;
  return AREA_NEIGHBOURS.flatMap((step) => {
    const x = cellX + BigInt(step.cellX),
      y = cellY + BigInt(step.cellY),
      area = `${systemId}/${x}/${y}`,
      signed = `${area}/${cellPeriod(ctx.db, x, y, reader.period)}`,
      signature = signatureOf(ctx.db, signed);
    if (!signature) return [];
    remember(signed, signature);
    return [{ pass: `${signed}/${signature}`, area, since }];
  });
}

/** The columns of `visible_ship_motion`. */
const motionRow = (ship: ShipMotionRow) => {
  const { shipId, systemId, cellX, cellY, serverTick } = ship,
    { x, y, vx, vy, heading, omega } = ship;
  return {
    ...{ shipId, systemId, cellX, cellY, serverTick },
    ...{ x, y, vx, vy, heading, omega },
  };
};
export const shipsIn = (db: Db, cell: AreaCell) =>
  db.shipArea.by_cell.filter([cell.systemId, cell.cellX, cell.cellY]);
/** The passing on of a pass is not hindered: it opens what everybody there may see anyway. */
export function sharedView<R>(
  read: (db: SharedView["db"], cell: AreaCell) => R[],
) {
  return (ctx: SharedView, { pass }: { pass: string }): R[] => {
    beginViewRun();
    leaveOutQueryBuilder();
    const cell = cellOf(ctx.db, pass);
    return cell ? read(ctx.db, cell) : [];
  };
}
export const areaShipMotion = sharedView((db, cell) => {
  const seen: ReturnType<typeof motionRow>[] = [];
  for (const { shipId } of shipsIn(db, cell)) {
    const ship = shipMotionOf(db, shipId) as ShipMotionRow | undefined;
    if (ship?.systemId !== cell.systemId) continue;
    // Somebody may have moved it by hand since: what is elsewhere is not told here.
    let at: SpatialCell;
    try {
      at = areaCellOf(ship);
    } catch {
      continue;
    }
    if (BigInt(at.cellX) === cell.cellX && BigInt(at.cellY) === cell.cellY)
      seen.push(motionRow(ship));
  }
  return seen;
});
/** The firing jets of a ship; none while its engines are being worked out anew. */
const exhaustOf = (db: Db, shipId: string) => {
  const firing = shownExhaust(db, shipId);
  return firing && !db.constructionFlightDirty.shipId.find(shipId)
    ? [firing]
    : [];
};
export const areaShipExhaust = sharedView((db, cell) =>
  [...shipsIn(db, cell)].flatMap(({ shipId }) => exhaustOf(db, shipId)),
);

/**
 * `visible_ship_motion` for everybody whom no pass brings the ships: without passes, and as long as a
 * page has not said that its areas have answered. For the others nothing, not even their own ship, so
 * that this view is not worked out at every step for each player.
 */
export const nearView =
  <R>(all: (ctx: View) => R[]) =>
  (ctx: View): R[] => {
    const reader = readerOf(ctx);
    return reader && readyWith(ctx, reader) ? [] : all(ctx);
  };
export const nearShipMotion = nearView(sharedViews.visibleShipMotion);
export const nearShipExhaust = nearView(sharedViews.visibleShipExhaust);
