/** The pulse is a snapshot, never a tracking grant. Only the scanner plot
 * reads its returns. The wave itself is an exterior effect within sight. */
import {
  Range,
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { SENSOR_PING as tuning } from "@sidereal/content/economy-private";
import {
  SPACE_DISCOVERY_RADIUS_METERS as EYES,
  withinSpaceDiscovery,
} from "@sidereal/sim/spatial-cells";
import type world from "./index";
import type { shipSensorPing, shipSensorReturns } from "./sensor-ping-tables";
import {
  spaceObserver,
  visibleShipIds,
  ownWorldAdmission,
} from "./shared-world-views";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import { sightPastGiants } from "./giant-asteroids";
import { isShipLockedInTransit } from "./gate-hold";
import { signalsChanged } from "./scanner-signals";
import { pilot, workingScannerReach } from "./ship-mount-activation";
import { leaveDark, isRunningDark } from "./ship-running-dark";
import { shownLowPingCharge } from "./shown-figures";
import { prefabPowerReady, spendSensorCharge } from "./ship-power";
import { holdsLoot } from "./salvage";
import { sensorShareAt } from "./zones";
import { rockInStation } from "./station-rocks";
import { scanFieldRocks } from "./asteroid-fields";
import { arrival, micros } from "./sensor-ping-plot";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Docked = (ctx: Read, id: string) => boolean;
type Pulse = Infer<typeof shipSensorPing.rowType>;
type Hit = Infer<typeof shipSensorReturns.rowType>["hits"][number];

function obstacle(ctx: Read, shipId: string, docked: Docked) {
  const { db } = ctx;
  if (docked(ctx, shipId)) return "Undock first";
  if (
    db.shipTransit.shipId.find(shipId)?.reason === "" ||
    [
      ...db.transitGateState.by_active_ship.filter(shipId),
      db.shipJumpDrive.shipId.find(shipId),
    ].some(
      (r) =>
        r &&
        ["alignment", "charging", "opening", "transit", "exit"].includes(
          r.phase,
        ),
    )
  )
    return "Finish transit first";
  return "";
}
export function ownSensorPing(ctx: Read, docked: Docked) {
  const [a] = ownWorldAdmission(ctx);
  if (!a || ctx.db.station.shipId.find(a.shipId)?.occupantId !== a.characterId)
    return [];
  const { shipId } = a;
  const row = ctx.db.shipSensorPing.shipId.find(shipId);
  const startMicros = row?.startMicros ?? 0n;
  const readyMicros = row?.readyMicros ?? 0n;
  const reason =
    obstacle(ctx, shipId, docked) ||
    (workingScannerReach(ctx, shipId) <= 0
      ? "Scanner offline"
      : shownLowPingCharge(ctx.db, shipId)
        ? "Low battery"
        : "");
  return [{ shipId, startMicros, readyMicros, reason }];
}

export function sendPing(ctx: Context, shipId: string, docked: Docked) {
  pilot(ctx, shipId);
  const { db } = ctx,
    startMicros = ctx.timestamp.microsSinceUnixEpoch;
  const old = db.shipSensorPing.shipId.find(shipId);
  if (old && old.readyMicros > startMicros)
    throw new SenderError("Sensor ping recharging");
  const reason = obstacle(ctx, shipId, docked);
  if (reason) throw new SenderError(reason);
  const source = shipMotionOf<ShipMotionRow>(db, shipId);
  const [a] = ownWorldAdmission(ctx);
  if (!source || a?.shipId !== shipId || a.systemId !== source.systemId)
    throw new SenderError("Enter space first");
  const { systemId, x, y } = source;
  const share = sensorShareAt(db, systemId);
  const rated = workingScannerReach(ctx, shipId) * tuning.reach;
  const rangeM = rated * share(source);
  if (!(rangeM > 0)) throw new SenderError("Needs a powered scanner");
  if (!spendSensorCharge(ctx, shipId, tuning.energy))
    throw new SenderError("Not enough battery charge");
  leaveDark(ctx, shipId, "ping");
  if (old) clearPing(ctx, old);
  const pulse: Pulse = {
    id: ctx.newUuidV4().toString(),
    shipId,
    systemId,
    x,
    y,
    startMicros,
    rangeM,
    speedMs: rangeM / tuning.seconds,
    holdSeconds: tuning.hold,
    loudRangeM: rangeM * tuning.loud,
    readyMicros:
      startMicros +
      micros(Math.max(tuning.cooldown, tuning.seconds + tuning.hold)),
    active: true,
    dueMicros: startMicros + micros(tuning.seconds + tuning.hold),
  };
  db.shipSensorPing.insert(pulse);
  signalsChanged(db, systemId);
  const hits = snapshot(ctx, pulse, rated, share);
  if (hits.length) {
    db.shipSensorReturns.insert({ shipId, hits });
    db.shipSensorWindow.insert({
      shipId,
      first: 0,
      end: 0,
      nextMicros: arrival(pulse, hits[0]!),
    });
  }
}

function snapshot(
  ctx: Context,
  p: Pulse,
  rated: number,
  share: ReturnType<typeof sensorShareAt>,
) {
  const { db } = ctx,
    { systemId, shipId, rangeM } = p;
  const clear = sightPastGiants(db, systemId, () => p, true);
  const hits: Hit[] = [],
    rocks: Hit[] = [],
    goods: Hit[] = [];
  const add = (
    into: Hit[],
    target: { x: number; y: number },
    key: string,
    channel: string,
    range = rangeM,
  ) => {
    const distance = Math.hypot(target.x - p.x, target.y - p.y);
    if (
      !(
        distance > EYES &&
        distance <= range &&
        distance <= rated * share(target)
      ) ||
      (clear && !clear(target))
    )
      return;
    // Quantise arrival as well. A precise timestamp would give back the
    // distance hidden by the scanner's 100 m position rounding.
    into.push({
      key,
      channel,
      distance: Math.min(rangeM, Math.ceil(distance / 100) * 100),
      x: Math.round(target.x / 100) * 100 || 0,
      y: Math.round(target.y / 100) * 100 || 0,
    });
  };
  for (const row of shipMotionsIn<ShipMotionRow>(db, systemId)) {
    const id = row.shipId;
    if (
      id === shipId ||
      Math.hypot(row.x - p.x, row.y - p.y) > rangeM ||
      isShipLockedInTransit(db, id)
    )
      continue;
    const dark = isRunningDark(db, id);
    add(
      hits,
      row,
      dark ? id + "|dark" : id,
      "Pulse",
      dark ? rangeM * tuning.quiet : rangeM,
    );
  }
  for (const row of db.salvageContainer.by_system.filter(systemId)) {
    if (
      row.shipId ||
      row.deckId ||
      row.expiresMicros <= p.startMicros ||
      !["ship_wreck", "scrap", "ore_chunk", "loot_crate"].includes(row.kind) ||
      Math.hypot(row.x - p.x, row.y - p.y) > rangeM ||
      !holdsLoot(ctx, row.containerId)
    )
      continue;
    add(
      goods,
      row,
      "goods:" + row.id,
      row.kind === "ship_wreck" ? "Wreck" : "Cargo",
    );
  }
  const inside = rockInStation(db, ctx.sender, systemId);
  for (const row of db.fieldAsteroid.by_system.filter(systemId)) {
    if (!inside(row)) add(rocks, row, "rock:" + row.id, "Rock");
  }
  scanFieldRocks(db, systemId, p, rangeM, (rock) => {
    if (!inside(rock)) add(rocks, rock, "rock:" + rock.id, "Rock");
    return rocks.length >= tuning.rocks;
  });
  const near = (a: Hit, b: Hit) => a.distance - b.distance;
  return hits
    .concat(
      goods.sort(near).slice(0, tuning.goods),
      rocks.sort(near).slice(0, tuning.rocks),
    )
    .sort(near);
}

function clearPing({ db }: Context, p: Pulse) {
  db.shipSensorWindow.shipId.delete(p.shipId);
  db.shipSensorReturns.shipId.delete(p.shipId);
  db.shipSensorPing.shipId.delete(p.shipId);
}
export function stepSensorPings(ctx: Context) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const due = new Range(null, { tag: "included", value: now });
  for (const p of [...db.shipSensorPing.by_due.filter(due)]) {
    const { shipId } = p;
    if (now >= p.readyMicros) {
      clearPing(ctx, p);
      if (p.active) signalsChanged(db, p.systemId);
    } else {
      db.shipSensorPing.shipId.update({
        ...p,
        active: false,
        dueMicros: p.readyMicros,
      });
      signalsChanged(db, p.systemId);
    }
  }
  for (const w of [...db.shipSensorWindow.iter()]) {
    if (
      !prefabPowerReady({ db }, w.shipId) &&
      (!db.shipSystemsDirty?.shipId.find(w.shipId) ||
        !db.shipPowerState?.shipId.find(w.shipId)?.corePowered)
    ) {
      db.shipSensorWindow.shipId.delete(w.shipId);
      db.shipSensorReturns.shipId.delete(w.shipId);
    }
  }
  for (const w of [...db.shipSensorWindow.by_due.filter(due)]) {
    const { shipId } = w,
      p = db.shipSensorPing.shipId.find(shipId),
      hits = db.shipSensorReturns.shipId.find(shipId)?.hits;
    if (!p || !hits) {
      db.shipSensorWindow.shipId.delete(shipId);
      db.shipSensorReturns.shipId.delete(shipId);
      continue;
    }
    let { first, end } = w;
    const held = micros(p.holdSeconds);
    while (end < hits.length && arrival(p, hits[end]!) <= now) end++;
    while (first < end && arrival(p, hits[first]!) + held <= now) first++;
    if (first === hits.length) {
      db.shipSensorWindow.shipId.delete(shipId);
      db.shipSensorReturns.shipId.delete(shipId);
    } else {
      const fade = arrival(p, hits[first]!) + held;
      const next = end < hits.length ? arrival(p, hits[end]!) : fade;
      db.shipSensorWindow.shipId.update({
        shipId,
        first,
        end,
        nextMicros: next < fade ? next : fade,
      });
    }
  }
}

export function visibleSensorPings(ctx: Read) {
  if (!ctx.db.shipSensorPing?.count()) return [];
  const observer = spaceObserver(ctx);
  if (!observer) return [];
  return visibleShipIds(ctx).flatMap((shipId) => {
    const row = ctx.db.shipSensorPing.shipId.find(shipId);
    if (
      !row?.active ||
      row.systemId !== observer.admitted.systemId ||
      !(
        (observer.fromShip && shipId === observer.admitted.shipId) ||
        withinSpaceDiscovery(observer.point, row)
      ) ||
      !observer.sees(row)
    )
      return [];
    const { id, systemId, x, y, startMicros, rangeM, speedMs, holdSeconds } =
      row;
    return [
      { id, shipId, systemId, x, y, startMicros, rangeM, speedMs, holdSeconds },
    ];
  });
}
