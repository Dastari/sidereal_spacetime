import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { ENCOUNTERS as rules } from "@sidereal/content/economy-private";
import { stationHullModel } from "@sidereal/sim/station-hull";
import { CAPTAIN, shieldTurn } from "@sidereal/sim/ship-captain";
import { FREIGHTER } from "@sidereal/sim/freighter";
import type world from "./index";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { stationStructureFor } from "./station-plans";
import { areaRulesReader } from "./zones";
import { mountDisabled } from "./ship-shields";
import { isShipLockedInTransit } from "./transit-gate";
import { isShipDestroyed } from "./combat-damage";
import { loadRig } from "./ship-mount-activation";
import { sightPastGiants } from "./giant-asteroids";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import { SHIELD_SECTORS } from "@sidereal/sim/combat-damage";
import type { Players } from "./pirate-ships";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];

/** One budget for the ships that fly. A wreck has no helm. Leave
 * space for a cutter when an ordinary flight uses the last free slot. */
export function roomForTraffic(db: Db, systemId: string, watch = false) {
  let room = rules.flying;
  for (const table of [db.pirateShip, db.patrolShip, db.freighter])
    for (const row of table.iter()) {
      if (
        row.stage === "beaten" ||
        shipMotionOf(db, row.shipId)?.systemId !== systemId
      )
        continue;
      if (table === db.patrolShip) watch = true;
      if (--room <= 0) return false;
    }
  return (
    room > 1 ||
    watch ||
    ![...db.stationPatrol.iter()].some(
      (r) =>
        r.on &&
        db.stationPlanHost.stationId.find(r.stationId)?.systemId === systemId,
    )
  );
}

function scannerReach(ctx: Context, p: ShipMotionRow) {
  if (isShipLockedInTransit(ctx.db, p.shipId) || isShipDestroyed(ctx, p.shipId))
    return 0;
  const rig = loadRig(ctx, p.shipId);
  if (!rig) return CAPTAIN.seesM;
  const share = areaRulesReader(ctx.db)(p).sensorShare;
  let reach: number = CAPTAIN.seesM;
  for (const a of rig.arcs)
    if (
      a.rangeM * share > reach &&
      rig.installed(a.mount)?.sensor &&
      rig.ready(a.mount) &&
      !mountDisabled(ctx, p.shipId, a.mount)
    )
      reach = a.rangeM * share;
  return reach;
}
/** Waking uses the reach of a working scanner in any bearing. A pilot
 * need only turn to look, and a change of heading cannot make a hull
 * vanish and then materialise again. This never grants a contact. */
export function nearAudience(
  ctx: Context,
  players: Players,
  point: { x: number; y: number },
) {
  if (
    players.all.some(
      (p) =>
        !("shipId" in p) &&
        Math.hypot(p.x - point.x, p.y - point.y) <= CAPTAIN.seesM,
    )
  )
    return true;
  return players.ships.some((p) => {
    const distance = Math.hypot(p.x - point.x, p.y - point.y);
    let reach = players.reach.get(p.shipId);
    if (reach === undefined) {
      reach = scannerReach(ctx, p);
      players.reach.set(p.shipId, reach);
    }
    return (
      reach > 0 &&
      distance <= reach &&
      sightPastGiants(ctx.db, p.systemId, () => p, true)?.(point) !== false
    );
  });
}

export function fightingStyle(prefab?: string) {
  if (prefab === "watch")
    return {
      range: rules.cutterRange,
      burst: rules.cutterBurst,
      pause: rules.cutterPause,
    };
  if (prefab === "rj.m.marauder-plan")
    return {
      range: rules.marauderRange,
      burst: rules.marauderBurst,
      pause: rules.marauderPause,
    };
  return {
    range: rules.jackalRange,
    burst: rules.jackalBurst,
    pause: rules.jackalPause,
  };
}

/** Turn a better charged bank to the attacker during the first half
 * of a pause. Leave time to bring fixed guns back to bear. */
export function shieldOrder(
  ctx: Context,
  ship: ShipMotionRow,
  target: ShipMotionRow,
  envelope: FlightEnvelope,
  since: bigint,
  { burst, pause }: ReturnType<typeof fightingStyle>,
) {
  const elapsed =
    (Number(ctx.timestamp.microsSinceUnixEpoch - since) / 1e6) %
    (burst + pause);
  if (elapsed < burst || elapsed > burst + pause / 2) return;
  const bank = (sector: number) =>
    ctx.db.shieldSector.key.find(ship.shipId + "|" + sector);
  const nose = bank(0);
  if (!nose?.powered || nose.chargeHp >= nose.capacityHp * rules.shield) return;
  const port = bank(1)?.chargeHp ?? 0,
    starboard = bank(SHIELD_SECTORS - 1)?.chargeHp ?? 0;
  if (Math.max(port, starboard) <= nose.chargeHp) return;
  return shieldTurn(ship, target, envelope, port > starboard ? -1 : 1);
}

const radii = new Map<string, number>();
/** Intercept, withdrawal and patrol must all route around station hulls. */
export function stationCircles(db: Db, systemId: string) {
  const circles = [];
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stage === "off") continue;
    const key = host.planId + "@" + host.planRevision;
    let radius = radii.get(key);
    if (radius === undefined) {
      const structure = stationStructureFor(db, host);
      radius = structure ? stationHullModel(structure).radiusM : 0;
      radii.set(key, radius);
    }
    if (radius)
      circles.push({
        x: host.x,
        y: host.y,
        radius: radius + FREIGHTER.clearanceM,
      });
  }
  return circles;
}
