/**
 * The state of a station: normal, something is closed, an alert in one part, or everybody out. Every
 * panel, floor line, door and shop follows this one row. It says what goes on and never who did it.
 *
 * An evacuation harms nobody and locks nobody in: doors on the way out stand open, shops stop
 * trading, and that is all.
 */
import { stationStaff } from "./station-staff";
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  DRILL_REACH_M,
  type ClosedPlace,
  type StationLevel,
} from "@sidereal/content/station-panels";
import type { StationPlan } from "@sidereal/content/station-plan";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import { stationRoutes } from "@sidereal/sim/station-escape";
import {
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { berthClaimOf } from "./station-berths";
import { shopKeyOf } from "./station-economy";
import { stationPower } from "./station-power";
import {
  stationPlaceOf,
  stationReach,
  stationStructureOf,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ViewContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
export type StationStateCause = "drill" | "story" | "power" | "developer";

/** A drill that nobody ends is over after this. */
export const DRILL_MS = 5 * 60_000;
/** And what a story brought about, if it names no time. */
export const STORY_MS = 10 * 60_000;
/** With so many of the public rooms dark everybody goes out, and comes back when it is well below. */
const DARK_OUT = 0.5,
  DARK_BACK = 0.25;

const nowMs = (ctx: Context) =>
  Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
const rowOf = (ctx: Pick<ViewContext, "db">, stationId: string) =>
  ctx.db.stationState?.stationId.find(stationId) ?? undefined;
export const stationEvacuated = (
  ctx: Pick<ViewContext, "db">,
  stationId: string,
) => rowOf(ctx, stationId)?.level === "evacuation";

export interface StationStateOrder {
  level: StationLevel;
  by: StationStateCause;
  danger?: readonly string[];
  /** Until it ends by itself. */
  lastsMs?: number;
}
type Row = NonNullable<ReturnType<typeof rowOf>>;
function save(ctx: Context, old: Row | undefined, row: Row) {
  if (old) ctx.db.stationState.stationId.update(row);
  else ctx.db.stationState.insert(row);
}
/** A closed place alone makes a notice. */
const resting = (closed: readonly ClosedPlace[]): StationLevel =>
  closed.length ? "notice" : "normal";

/**
 * Bring a station into a state. A drill never takes the place of the real thing, and only who called
 * it, or a developer, calls it off. False when nothing was changed.
 */
export function setStationState(
  ctx: Context,
  stationId: string,
  { level, by, danger = [], lastsMs = 0 }: StationStateOrder,
): boolean {
  if (!ctx.db.stationState) return false;
  const old = rowOf(ctx, stationId),
    raised = old?.level === "alert" || old?.level === "evacuation",
    calm = level === "normal" || level === "notice";
  if (raised && old.by !== by && by !== "developer" && (calm || !old.drill))
    return false;
  if (calm && !raised) return false;
  const closed = closedPlaces(ctx, stationId),
    next = calm ? resting(closed) : level;
  if (raised && old.level === next && old.by === by) return false;
  save(ctx, old, {
    stationId,
    level: next,
    before: old?.level ?? "normal",
    danger: calm ? [] : [...danger],
    closed,
    sinceMs: nowMs(ctx),
    drill: by === "drill" && !calm,
    by: calm ? "" : by,
    untilMs: calm || !lastsMs ? 0 : nowMs(ctx) + lastsMs,
  });
  return true;
}

/** Rooms, doors and lifts that are shut for everybody now. Nothing about staff rooms. */
function closedPlaces(ctx: Context, stationId: string): ClosedPlace[] {
  const station = stationStructureOf(ctx, stationId),
    closed: ClosedPlace[] = [];
  if (!station) return closed;
  const { plan } = station,
    rooms = publicRooms(plan),
    power = stationPower(ctx, stationId);
  const shops = new Set<string>();
  for (const shop of STATION_SHOPS) {
    if (shop.planId !== plan.id || !("room" in shop.place) || shop.closed)
      continue;
    const { room } = shop.place;
    if (!rooms.has(room) || shops.has(room)) continue;
    shops.add(room);
    if (power.room(room).level !== "mains")
      closed.push({ place: room, why: "no-power" });
    else if (
      ctx.db.stationShopState?.shopKey.find(shopKeyOf(stationId, shop.id))
        ?.open === false
    )
      closed.push({ place: room, why: "closed" });
  }
  for (const { id, kind, stops } of plan.links)
    if (
      kind === "lift" &&
      stops.some(({ room }) => rooms.has(room)) &&
      power.link(id).level !== "mains"
    )
      closed.push({ place: id, why: "no-power" });
  for (const { wayId, locked } of ctx.db.stationDoorState?.by_station.filter(
    stationId,
  ) ?? []) {
    const door = locked && plan.doors.find(({ id }) => id === wayId);
    if (door && rooms.has(door.a) && rooms.has(door.b))
      closed.push({ place: wayId, why: "locked" });
  }
  return closed.sort((a, b) => (a.place < b.place ? -1 : 1));
}
const publicRooms = (plan: StationPlan) =>
  new Set(
    plan.rooms
      .filter(({ access, kind }) => access === "public" && kind !== "void")
      .map(({ id }) => id),
  );

/** A shop, a door, a lift or a light changed: call this when it did, not in every step. */
export function noteStationClosed(ctx: Context, stationId: string) {
  if (!ctx.db.stationState) return;
  const old = rowOf(ctx, stationId),
    closed = closedPlaces(ctx, stationId),
    known = old?.closed ?? [];
  if (
    closed.length === known.length &&
    closed.every(
      ({ place, why }, i) => known[i]!.place === place && known[i]!.why === why,
    )
  )
    return;
  const calm = !old || old.level === "normal" || old.level === "notice",
    level = calm ? resting(closed) : old.level,
    turns = level !== (old?.level ?? "normal");
  save(ctx, old, {
    ...(old ?? {
      stationId,
      ...{ before: "normal", danger: [], drill: false, by: "", untilMs: 0 },
    }),
    ...(turns && { before: old?.level ?? "normal" }),
    level,
    closed,
    sinceMs: turns || !old ? nowMs(ctx) : old.sinceMs,
  });
}

/** The light of a section changed. A station that is dark for the most part is left. */
export function stateSectionPower(ctx: Context, stationId: string) {
  noteStationClosed(ctx, stationId);
  const station = stationStructureOf(ctx, stationId);
  if (!station || !ctx.db.stationState) return;
  const rooms = publicRooms(station.plan),
    power = stationPower(ctx, stationId);
  let dark = 0;
  for (const room of rooms)
    if (["emergency", "off"].includes(power.room(room).level)) dark++;
  const share = dark / rooms.size;
  if (share >= DARK_OUT)
    setStationState(ctx, stationId, { level: "evacuation", by: "power" });
  else if (share < DARK_BACK)
    setStationState(ctx, stationId, { level: "normal", by: "power" });
}

/** Once per world step: what ends by itself. */
export function stepStationState(ctx: Context, stationId: string) {
  const row = rowOf(ctx, stationId);
  if (row?.untilMs && row.untilMs <= nowMs(ctx))
    setStationState(ctx, stationId, {
      level: "normal",
      by: row.by as StationStateCause,
    });
}

const wayDoors = new WeakMap<CompiledStation, Map<string, Set<string>>>();
/** The doors that stand open while everybody leaves: all between public rooms that lie on a way out.
 * A lock does not hold them; what is for staff stays shut and lets out who is behind it. */
export function doorsHeldOpen(
  ctx: Context,
  stationId: string,
  station: CompiledStation,
): ReadonlySet<string> | undefined {
  const row = rowOf(ctx, stationId);
  if (row?.level !== "evacuation") return undefined;
  let known = wayDoors.get(station);
  if (!known) wayDoors.set(station, (known = new Map()));
  const key = row.danger.join();
  let held = known.get(key);
  if (!held) {
    const { plan } = station,
      rooms = publicRooms(plan),
      pads = new Set(plan.berths.flatMap(({ hangar }) => hangar ?? [])),
      onWay = stationRoutes(plan, { rooms: new Set(row.danger) }).doors();
    held = new Set(
      plan.doors
        .filter(
          ({ id, a, b, kind }) =>
            onWay.has(id) &&
            kind !== "airlock" &&
            [a, b].every((room) => rooms.has(room) && !pads.has(room)),
        )
        .map(({ id }) => id),
    );
    known.set(key, held);
  }
  return held;
}

/** At the panel of the security room: practise it, or end the practice. */
export function setStationDrill(ctx: Context, { on }: { on: boolean }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor?.connected ? stationPlaceOf(ctx, actor.id) : undefined;
  if (!actor || !place) throw new SenderError("You are not on a station");
  const { deck, x, y } = place,
    { plan } = place.station;
  const panel = plan.fixtures.find((f) => {
    if (f.kind !== "drill-panel" || f.deck !== deck || !f.size) return false;
    const wing = plan.wings.find(({ id }) => id === f.wing)!,
      [px, py] = stationToWing(wing, [x, y]),
      [w, d] = f.size,
      [across, deep] = f.rotationDeg % 180 ? [d, w] : [w, d];
    // To the edge of the panel, which stands in its own way.
    const near = (at: number, c: number, size: number) =>
      Math.min(Math.max(at, c - size / 2 - 0.1), c + size / 2 + 0.1);
    const [ax, ay] = wingToStation(wing, [
      near(px, f.at[0], across),
      near(py, f.at[1], deep),
    ]);
    return stationReach(ctx, place, { deck, x: ax, y: ay }, DRILL_REACH_M);
  });
  if (!panel) throw new SenderError("Go to the drill panel first");
  // Testers count as staff until stations have staff.
  if (!stationStaff(ctx.db, actor.owner)) throw new SenderError("Staff only");
  const row = rowOf(ctx, place.stationId);
  if (row && !row.drill && ["alert", "evacuation"].includes(row.level))
    throw new SenderError("This is not a drill");
  setStationState(ctx, place.stationId, {
    level: on ? "evacuation" : "normal",
    by: "drill",
    lastsMs: DRILL_MS,
  });
}

/** For those who walk on the station, and those whose ship is docked there. */
export function ownStationState(ctx: ViewContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor) return [];
  const visit = ctx.db.stationVisit?.characterId.find(actor.id),
    claim = visit ? undefined : berthClaimOf(ctx.db, actor.shipId),
    stationId =
      visit?.stationId ??
      (claim?.phase === "docked" ? claim.stationId : undefined),
    row = stationId && rowOf(ctx, stationId);
  if (!row) return [];
  const { by: _by, untilMs: _until, ...told } = row;
  return [told];
}
