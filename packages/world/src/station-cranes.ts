/**
 * Cranes at work (#1823). One carries goods between the crates of factory lines below it, by simple orders.
 *
 * What keeps goods from being lost or doubled: they leave a crate and come into the row of the crane in one
 * transaction, and leave that row for the other crate in one. What the other crate cannot take stays in the row,
 * and the crane waits there with it. Its way is worked out from the row and the clock, so nothing is written while
 * it moves; the world step only looks whether the next time in the row has come.
 */
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { FACTORY_GOODS_IDS } from "@sidereal/content/factory-goods";
import {
  CRANE_LOAD_KG,
  type Crane,
  type CraneOrder,
} from "@sidereal/content/gantry";
import {
  CRANE_ORDERS_MAX,
  craneBlocked,
  craneNext,
  craneOf,
  craneOrderFault,
  craneStore,
  craneTrip,
  type CraneRun,
  type CraneStage,
} from "@sidereal/sim/crane-work";
import { craneDesks } from "@sidereal/sim/crane-desk";
import { craneRest, craneTimes } from "@sidereal/sim/crane";
import { canReachStationFixture } from "@sidereal/sim/station-armoury";
import { stationToWing } from "@sidereal/sim/station-structure";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { isPieceScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import { checkReceipt, writeReceipt } from "./eva-docking";
import { craneLoad, putLoad, takeLoad, type CraneLoad } from "./factory-lines";
import { changeStationLoad, stationPower } from "./station-power";
import { stationStructureFor } from "./station-plans";
import {
  stationFrame,
  stationPeople,
  stationPlace,
  upOnGantryM,
  stationSight,
  type StationReadContext,
} from "./station-visit";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Context["db"];
type Row = NonNullable<ReturnType<Db["stationCrane"]["id"]["find"]>>;
type Host = NonNullable<ReturnType<Db["stationPlanHost"]["stationId"]["find"]>>;

/** How often a crane without work looks for some. */
const LOOK_MICROS = 15_000_000n;
/** How often a crane at work looks for people below it. */
const PEOPLE_MICROS = 250_000n;
/** A crane that waits with its load tries again. */
const AGAIN_MICROS = 5_000_000n;
/** While somebody is in the way only the look for people lets it go on. */
const LONG_MICROS = 3_600_000_000n;
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const keyOf = (stationId: string, craneId: string) => `${stationId}/${craneId}`;
const fail = (message: string): never => {
  throw new SenderError(message);
};
const runOf = (row: Row): CraneRun => ({
  ...row,
  stage: row.stage as CraneStage,
});

function ordersOf(
  db: ViewContext["db"],
  stationId: string,
  crane: Crane,
): { on: boolean; orders: CraneOrder[] } {
  const own = db.stationCraneOrders?.id.find(keyOf(stationId, crane.id));
  return own
    ? { on: own.on, orders: JSON.parse(own.ordersJson) }
    : { on: !!crane.orders?.length, orders: crane.orders ?? [] };
}
const hasPower = (
  ctx: StationReadContext,
  stationId: string,
  crane: Crane,
): boolean => stationPower(ctx, stationId).room(crane.room).level === "mains";

/** Under way it draws power from its hall, at rest nothing: the station adds up again only when that changes. */
function save(ctx: Context, row: Row) {
  const { id } = ctx.db.stationCrane,
    old = id.find(row.id),
    next = { ...row, revision: (old?.revision ?? 0n) + 1n };
  const write = () => {
    if (old) id.update(next);
    else ctx.db.stationCrane.insert(next);
  };
  if (!old?.stage === !next.stage) write();
  else changeStationLoad(ctx, row.stationId, write);
}

/** After the lines and berths of a step: cranes whose time has come, and once in a while those without work. */
export function stepStationCranes(ctx: Context, previous: bigint | undefined) {
  const { stationCrane } = ctx.db;
  if (!stationCrane) return;
  const now = nowOf(ctx),
    people = periodStarts(previous, now, PEOPLE_MICROS);
  for (const row of [...stationCrane.iter()]) {
    if (!row.nextMicros) continue;
    if (now >= row.nextMicros) turn(ctx, row);
    else if (people && row.stage && row.note !== "full") watch(ctx, row);
  }
  if (!periodStarts(previous, now, LOOK_MICROS)) return;
  for (const host of ctx.db.stationPlanHost.iter())
    for (const crane of stationStructureFor(ctx.db, host)?.plan.cranes ?? []) {
      const row = stationCrane.id.find(keyOf(host.stationId, crane.id));
      if (!row?.nextMicros) begin(ctx, host, crane, row ?? undefined);
    }
}
function placeOf(ctx: Context, row: Row) {
  const host = ctx.db.stationPlanHost.stationId.find(row.stationId),
    station = host && stationStructureFor(ctx.db, host),
    crane = station && craneOf(station.plan, row.craneId);
  return host && station && crane ? { host, station, crane } : undefined;
}

/** Somebody below it, or no power: it stops where it is, and goes on when it can. */
function watch(ctx: Context, row: Row) {
  const at = placeOf(ctx, row);
  if (!at) return;
  const { crane, station } = at,
    now = nowOf(ctx),
    wing = station.plan.wings.find(({ id }) => id === crane.wing)!;
  const people = function* () {
    for (const { deck, x, y } of stationPeople(ctx, row.stationId))
      if (deck === crane.deck) yield stationToWing(wing, [x, y]);
  };
  const note = !hasPower(ctx, row.stationId, crane)
    ? "power"
    : craneBlocked(crane, runOf(row), now, people())
      ? "people"
      : "";
  if (note === row.note) return;
  if (note) {
    save(ctx, {
      ...row,
      note,
      pausedMicros: row.pausedMicros || now,
      // Far away: nothing happens by itself until it goes on.
      nextMicros: now + LONG_MICROS,
    });
    return;
  }
  const next = {
    ...row,
    note,
    startMicros: row.startMicros + (now - row.pausedMicros),
    pausedMicros: 0n,
  };
  save(ctx, { ...next, nextMicros: craneNext(crane, runOf(next)) });
}

/** The next thing in its trip happens now. */
function turn(ctx: Context, row: Row) {
  const at = placeOf(ctx, row),
    now = nowOf(ctx);
  // Without its station it keeps what it holds.
  if (!at) return save(ctx, { ...row, nextMicros: now + 60_000_000n });
  const { crane, host } = at;
  if (row.pausedMicros && row.note !== "full")
    return save(ctx, { ...row, nextMicros: now + LONG_MICROS });
  const step = (change: Partial<Row>) => {
    const next = { ...row, ...change };
    save(ctx, { ...next, nextMicros: craneNext(crane, runOf(next)) });
  };
  if (row.stage === "fetch") {
    const { fromId, toId, goods } = row,
      most = CRANE_LOAD_KG[crane.kind],
      found = craneLoad(ctx, fromId, toId, goods, most),
      load = found ? takeLoad(ctx, fromId, found) : [];
    // Somebody else was faster: the hook goes up again with nothing.
    if (!load.length)
      return step({ stage: "back", ...turnedBack(crane, row, now) });
    return step({ stage: "carry", loadJson: JSON.stringify(load) });
  }
  if (row.stage === "carry") {
    const left = putLoad(
      ctx,
      row.toId,
      JSON.parse(row.loadJson) as CraneLoad[],
    );
    if (left.length)
      return save(ctx, {
        ...row,
        loadJson: JSON.stringify(left),
        note: "full",
        pausedMicros: row.pausedMicros || now,
        nextMicros: now + AGAIN_MICROS,
      });
    return step({
      stage: "back",
      loadJson: "[]",
      note: "",
      startMicros: row.pausedMicros
        ? row.startMicros + (now - row.pausedMicros)
        : row.startMicros,
      pausedMicros: 0n,
    });
  }
  const rested: Row = {
    ...row,
    stage: "",
    restX: row.toX,
    restY: row.toY,
    nextMicros: 0n,
  };
  if (!begin(ctx, host, crane, rested)) save(ctx, rested);
}
/** A trip that ends at the crate it wanted to take from. */
function turnedBack(crane: Crane, row: Row, now: bigint) {
  const change = { toX: row.fromX, toY: row.fromY, note: "" };
  const { free } = craneTimes(crane, craneTrip(runOf({ ...row, ...change })));
  return {
    ...change,
    startMicros: now - BigInt(Math.round(free * 1e6)),
    pausedMicros: 0n,
  };
}

/** Look at the orders, each in its turn, and start the first that can be done. */
function begin(
  ctx: Context,
  { stationId }: Host,
  crane: Crane,
  row: Row | undefined,
): boolean {
  const { on, orders } = ordersOf(ctx.db, stationId, crane);
  if (!on || !orders.length || !hasPower(ctx, stationId, crane)) return false;
  const first = row?.turn ?? 0;
  for (let n = 0; n < orders.length; n++) {
    const i = (first + n) % orders.length,
      order = orders[i]!,
      [fromId, toId] = [
        `${stationId}/${order.from}`,
        `${stationId}/${order.to}`,
      ],
      from = craneStore(crane, order.from),
      to = craneStore(crane, order.to);
    if (!from || !to) continue;
    const goods = order.goods ?? "";
    if (!craneLoad(ctx, fromId, toId, goods, CRANE_LOAD_KG[crane.kind]))
      continue;
    const rest = row ? [row.restX, row.restY] : craneRest(crane),
      now = nowOf(ctx);
    const next: Row = {
      id: keyOf(stationId, crane.id),
      stationId,
      craneId: crane.id,
      stage: "fetch",
      restX: rest[0]!,
      restY: rest[1]!,
      fromX: from.at[0],
      fromY: from.at[1],
      toX: to.at[0],
      toY: to.at[1],
      startMicros: now,
      pausedMicros: 0n,
      note: "",
      nextMicros: 0n,
      fromId,
      toId,
      goods,
      loadJson: "[]",
      turn: (i + 1) % orders.length,
      revision: 0n,
    };
    next.nextMicros = craneNext(crane, runOf(next));
    save(ctx, next);
    return true;
  }
  return false;
}

/** Turn a crane on or off and say what it carries, at its desk. Asking twice changes nothing. */
export function setStationCrane(
  ctx: Context,
  args: {
    stationId: string;
    craneId: string;
    on: boolean;
    ordersJson: string;
    operationId: string;
  },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlace(ctx, actor),
    crane =
      place?.stationId === args.stationId &&
      craneOf(place.station.plan, args.craneId);
  if (!actor || !place || !crane) return fail("You are not at this crane");
  const request = JSON.stringify({ kind: "station_crane", ...args });
  if (checkReceipt(ctx, actor.id, args.operationId, request)) return;
  if (!mayOrder(ctx)) fail("Only the staff of this station may use the desk");
  const at = craneDesks(place.station).find((d) => d.craneId === crane.id);
  if (
    !at ||
    Math.abs(upOnGantryM(place)) > 0.6 ||
    !canReachStationFixture(
      stationFrame(ctx, place, place),
      place.stationId,
      place,
      at.desk,
    )
  )
    fail("Go to the desk of the crane first");
  if (crane.desk && isPieceScreenBroken(ctx.db, place, crane.room, crane.desk))
    fail(SCREEN_BROKEN_NOTICE);
  const orders = readOrders(args.ordersJson);
  for (const order of orders) {
    const fault = craneOrderFault(crane, order);
    if (fault) fail(fault);
    if (order.goods && !FACTORY_GOODS_IDS.includes(order.goods))
      fail("A crane carries factory goods only");
  }
  const id = keyOf(args.stationId, crane.id),
    old = ctx.db.stationCraneOrders.id.find(id),
    row = {
      id,
      stationId: args.stationId,
      on: args.on,
      ordersJson: JSON.stringify(orders),
      revision: (old?.revision ?? 0n) + 1n,
    };
  if (old) ctx.db.stationCraneOrders.id.update(row);
  else ctx.db.stationCraneOrders.insert(row);
  writeReceipt(
    ctx,
    actor.id,
    args.operationId,
    request,
    args.stationId,
    row.revision,
  );
}
function readOrders(json: string): CraneOrder[] {
  let read: unknown;
  try {
    read = json.length <= 4000 ? JSON.parse(json) : undefined;
  } catch {
    read = undefined;
  }
  if (!Array.isArray(read) || read.length > CRANE_ORDERS_MAX)
    return fail("These orders cannot be read");
  return read.map((order: Partial<CraneOrder> | null) => {
    const { from, to, goods } = order ?? {};
    if (typeof from !== "string" || typeof to !== "string")
      return fail("These orders cannot be read");
    return {
      from,
      to,
      ...(typeof goods === "string" && goods && { goods }),
    };
  });
}
/** A tester, until stations have staff; as with the machines of a station. */
const mayOrder = (ctx: ViewContext) => stationStaff(ctx.db, ctx.sender);

/** The cranes in the rooms that somebody on the station sees. */
export function visibleStationCranes(ctx: ViewContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlace(ctx, actor),
    cranes = place?.station.plan.cranes;
  if (!place || !cranes?.length) return [];
  const { seesRoom } = stationSight(ctx, place),
    staff = mayOrder(ctx);
  return cranes
    .filter(({ room }) => seesRoom(room))
    .map((crane) => {
      const { stationId } = place,
        id = keyOf(stationId, crane.id),
        { on, orders } = ordersOf(ctx.db, stationId, crane),
        [restX, restY] = craneRest(crane),
        still = {
          stage: "",
          restX,
          restY,
          fromX: restX,
          fromY: restY,
          toX: restX,
          toY: restY,
          startMicros: 0n,
          pausedMicros: 0n,
          note: "",
        };
      return {
        ...(ctx.db.stationCrane.id.find(id) ?? still),
        id,
        stationId,
        craneId: crane.id,
        on,
        powered: hasPower(ctx, stationId, crane),
        mayOrder: staff,
        ordersJson: staff ? JSON.stringify(orders) : "[]",
      };
    });
}
