import { factionAccount } from "./captain-accounts";
import { CAPTAIN_RULES } from "@sidereal/content/shop-economy";
/**
 * The patrol of a station (#1224, wiki `Design/Features/Proposed/Computer-Flown Ships`). When a pirate
 * warns or attacks a ship near the station, one ship of the Common Watch comes from there, tells the
 * pirate to stop, and shoots if it does not. It is there only while it is needed, and it obeys the rules
 * of every ship. It never aims at anybody but pirates: whoever hits it gets words from its station
 * (`station-defence.ts`). Off until an operator turns it on.
 */
import {
  type InferSchema,
  type ReducerCtx,
  SenderError,
  type ViewCtx,
} from "spacetimedb/server";
import type { Infer } from "spacetimedb";
import { ENCOUNTERS as rules } from "@sidereal/content/economy-private";
import {
  roomForTraffic,
  nearAudience,
  stationCircles,
  fightingStyle,
  shieldOrder,
} from "./traffic-watch";
import { shipIdentifies } from "./space-witness";
import { shipName } from "@sidereal/content/display-names";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { WATCH_SHIPS } from "@sidereal/content/prefabs";
import { SHARED_SYSTEM_MAX_TOTAL_SHIPS } from "@sidereal/content/shared-system";
import { guidance, ROCK_ROOM_M } from "@sidereal/sim/autopilot";
import {
  CAPTAIN,
  cruisesFrom,
  facePast,
  holdsTrigger,
  partToAimAt,
  roundRocks,
} from "@sidereal/sim/ship-captain";
import {
  nextPatrolStage,
  PATROL,
  type PatrolStage,
} from "@sidereal/sim/ship-patrol";

import { visibleShipIds } from "./shared-world-views";
import { activeCharacterFor } from "./active-character";
import { rockInCircle, rocksOnTheWay } from "./asteroid-fields";
import { isShipDestroyed } from "./combat-damage";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import { armCrewShip } from "./crew-ship-rounds";
import type world from "./index";
import type { patrolShip } from "./patrol-tables";
import {
  aimOf,
  apart,
  fightingParts,
  flownEnvelope,
  hullsBetween,
  helmsOf,
  PIRATES,
  type Players,
  playersIn,
  removeShip,
  shareLeft,
  slowWreck,
  stockAt,
} from "./pirate-ships";
import { installPrefabShip, prepareShipDesign } from "./prefab-ship-authority";
import { shipPrefabBinding } from "./ship-logic";
import { settleShipLoss } from "./ship-lost";
import {
  shipMotionOf,
  shipMotionsIn,
  shipPlacesIn,
  type ShipMotionRow,
} from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { prefabPowerReady } from "./ship-power";
import { fireAtPart, gunsLoaded } from "./ship-mount-activation";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Definition = ReturnType<typeof resolveShipFlightDefinition>;
type Patrol = Infer<typeof patrolShip.rowType>;
type Fix = { x: number; y: number };

const SECOND = 1_000_000n,
  LOOK = 200_000n;
const nowOf = (ctx: Context) => ctx.timestamp.microsSinceUnixEpoch;
const motionOf = (db: Context["db"], shipId: string) =>
  shipMotionOf<ShipMotionRow>(db, shipId);
/** What the Watch sends when somebody calls. */
const CUTTER = WATCH_SHIPS.find(({ role }) => role === "Cutter")!;
/** Ships that are ready now. */
export const stockOf = (
  row: { stock: number; stockMicros: bigint },
  now: bigint,
) => stockAt({ ...row, ships: PATROL.ships - PIRATES.spare }, now);

/** The switch. The stock is full when a station gets its first patrol. */
export function setStationPatrol(
  ctx: Context,
  args: { operationId: string; stationId: string; on: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-station-patrol",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const { stationId, on } = args,
    now = nowOf(ctx),
    old = db.stationPatrol.stationId.find(stationId);
  if (!db.stationPlanHost.stationId.find(stationId))
    throw new SenderError("No such station");
  const row = {
    ...{ stationId, on },
    ...(old ? stockOf(old, now) : { stock: PATROL.ships, stockMicros: now }),
  };
  if (old) db.stationPatrol.stationId.update(row);
  else db.stationPatrol.insert(row);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(row),
    createdMicros: now,
  });
}

/** Everything of one step, for the physics. Undefined: no patrol is flying. */
export function patrolsAtTheHelm(ctx: Context) {
  const { db } = ctx;
  if (db.patrolShip.count() === 0n) return undefined;
  const flying = new Map<string, Patrol>();
  for (const row of db.patrolShip.iter())
    if (row.stage !== "beaten") flying.set(row.shipId, row);
  if (!flying.size) return undefined;
  return {
    ordered: (shipId: string) => flying.has(shipId),
    powerLost(shipId: string) {
      const row = flying.get(shipId);
      if (row && !row.stuckMicros)
        db.patrolShip.shipId.update({
          ...row,
          stuckMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
    },
    steer(ship: ShipMotionRow, definition: Definition) {
      const row = flying.get(ship.shipId);
      if (!row) return;
      const envelope = flownEnvelope(db, ship.shipId, definition);
      if (!!envelope === row.stuckMicros > 0n)
        db.patrolShip.shipId.update({
          ...row,
          stuckMicros: envelope ? 0n : nowOf(ctx),
        });
      if (!envelope) return;
      const wide = shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? 30,
        solid = (goal: Fix, beside: number) => [
          ...rocksOnTheWay(
            ...([db, ship.systemId, ship, goal, CAPTAIN.seesM] as const),
            beside + ROCK_ROOM_M,
          ),
          ...stationCircles(db, ship.systemId),
        ],
        pirate = motionOf(db, row.pirateShipId);
      if (pirate && row.stage !== "home") {
        // Without the cruise drive: guns and shields would rest until the ship is there. It makes for
        // whoever called, because that is where the pirate goes, too.
        const warns = row.stage !== "attack",
          helped =
            row.stage === "coming" ? motionOf(db, row.helpedShipId) : undefined,
          to = helped && apart(ship, helped) > CAPTAIN.seesM ? helped : pirate;
        const style = fightingStyle("watch");
        if (!warns) {
          const order = shieldOrder(
            ctx,
            ship,
            pirate,
            envelope,
            row.stageMicros,
            style,
          );
          if (order) return order;
        }
        return facePast(
          ship,
          to,
          warns ? to : aimOf(db, row, pirate),
          warns ? CAPTAIN.warnM : style.range,
          envelope,
          [
            ...solid(to, wide + CAPTAIN.warnM / 2),
            ...hullsBetween(db, ship, to),
          ],
          wide,
        );
      }
      const goal = homeOf(db, row, ship);
      const { turn, throttle, sprint } = guidance(
        ship,
        roundRocks(ship, goal, solid(goal, wide), wide) ?? goal,
        envelope,
      );
      return { turn, throttle, sprint };
    },
  };
}
/** The edge of the space round its station, on its own side. */
function homeOf(db: Context["db"], row: Patrol, ship: Fix): Fix {
  const host = db.stationPlanHost.stationId.find(row.stationId);
  if (!host) return ship;
  const part = PATROL.clearOfStationM / (apart(host, ship) || 1);
  return {
    x: host.x + (ship.x - host.x) * part,
    y: host.y + (ship.y - host.y) * part,
  };
}
/** For the power of the ship: guns and shields rest in cruise. */
export function patrolCruises(db: Context["db"], row: Patrol) {
  const ship = row.stage === "home" ? motionOf(db, row.shipId) : undefined;
  return !!ship && cruisesFrom(ship, homeOf(db, row, ship));
}

/** Once per world step, after the physics and after the pirates. */
export function stepPatrols(ctx: Context, previous: bigint | undefined) {
  const { db } = ctx,
    now = nowOf(ctx);
  if (db.stationPatrol.count() === 0n) return;
  const look = periodStarts(previous, now, LOOK),
    second = periodStarts(previous, now, SECOND);
  const seen = new Map<string, Players>(),
    players = (systemId: string) => {
      const known = seen.get(systemId) ?? playersIn(ctx, systemId);
      seen.set(systemId, known);
      return known;
    };
  for (const row of [...db.patrolShip.iter()]) {
    if (row.stage === "beaten") {
      if (second) clearWreck(ctx, row, players);
    } else if (look) think(ctx, row, players);
    const at = db.patrolShip.shipId.find(row.shipId);
    // Who cannot steer cannot fire: the rule of every helm.
    if (at?.stage !== "attack" || at.stuckMicros) continue;
    const style = fightingStyle("watch");
    if (
      !at.aimAt ||
      !holdsTrigger(
        Number(now - at.stageMicros) / 1e6,
        style.burst,
        style.pause,
      )
    )
      continue;
    const pirate = motionOf(db, at.pirateShipId),
      ship = motionOf(db, at.shipId);
    // It holds its fire while another hull is in the way.
    if (
      pirate &&
      ship &&
      prefabPowerReady(ctx, ship.shipId) &&
      apart(ship, pirate) <= CAPTAIN.seesM &&
      shipIdentifies(ctx, ship.shipId, pirate.shipId) &&
      !isShipDestroyed(ctx, pirate.shipId)
    )
      fireAtPart(ctx, ship, pirate.shipId, aimOf(db, at, pirate));
  }
  if (!second || db.pirateShip.count() === 0n) return;
  for (const { stationId, on } of [...db.stationPatrol.iter()])
    if (on) answer(ctx, stationId, players);
}

/** The nearest pirate that threatens a ship within reach of this station. */
function callAt({ db }: Context, stationId: string) {
  const host = db.stationPlanHost.stationId.find(stationId);
  if (!host || host.stage === "off") return;
  let best: { pirate: ShipMotionRow; helped: string; far: number } | undefined;
  for (const { shipId, stage, targetShipId } of db.pirateShip.iter()) {
    if (stage !== "warning" && stage !== "attack") continue;
    const pirate = motionOf(db, shipId),
      far = pirate ? apart(pirate, host) : Infinity;
    if (
      pirate?.systemId === host.systemId &&
      far <= Math.min(PATROL.reachM, best?.far ?? Infinity)
    )
      best = { pirate, helped: targetShipId, far };
  }
  return best && { ...best, host };
}
/** Sends a ship, or turns one round that is on its way home. */
function answer(
  ctx: Context,
  stationId: string,
  players: (systemId: string) => Players,
) {
  const { db } = ctx,
    now = nowOf(ctx),
    call = callAt(ctx, stationId);
  if (!call) return;
  const { pirate, helped, host } = call,
    out = [...db.patrolShip.iter()].filter(
      (p) => p.stationId === stationId && p.stage !== "beaten",
    );
  if (out.length) {
    const [ship] = out;
    if (ship!.stage === "home" && ship!.pirateShipId !== pirate.shipId)
      db.patrolShip.shipId.update({
        ...{ ...ship!, stage: "coming", stageMicros: now, aloneMicros: 0n },
        ...{ pirateShipId: pirate.shipId, helpedShipId: helped },
      });
    return;
  }
  const row = db.stationPatrol.stationId.find(stationId)!,
    left = stockOf(row, now);
  if (left.stock < 1 || !roomForTraffic(db, host.systemId, true)) return;
  if (shipPlacesIn(db, host.systemId) >= SHARED_SYSTEM_MAX_TOTAL_SHIPS - 6)
    return;
  // On the side of its station, as near as nobody would see it appear.
  const { all } = players(host.systemId),
    ships = [...shipMotionsIn<ShipMotionRow>(db, host.systemId)],
    home = Math.atan2(host.y - pirate.y, host.x - pirate.x);
  let at: Fix | undefined;
  for (let i = 0; i < 24 && !at; i++) {
    const a = home + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 12),
      far = PATROL.outOfSightM + rules.dispatch,
      spot = {
        x: pirate.x + Math.cos(a) * far,
        y: pirate.y + Math.sin(a) * far,
      };
    if (
      all.every((p) => apart(p, spot) >= PATROL.outOfSightM) &&
      nearAudience(ctx, players(host.systemId), spot) &&
      ships.every((s) => apart(s, spot) >= 150) &&
      apart(host, spot) >= PATROL.clearOfStationM &&
      !rockInCircle(db, host.systemId, spot, 60)
    )
      at = spot;
  }
  // The work for its design is spread over the seconds before.
  if (!at || !prepareShipDesign(CUTTER.id)) return;
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: CUTTER.id,
      name: shipName(CUTTER),
      pose: {
        ...{ kind: "at", systemId: host.systemId, ...at },
        heading: Math.atan2(at.x - pirate.x, pirate.y - at.y),
      },
    },
    { boardActor: false, unowned: true },
  );
  armCrewShip(ctx, shipId, false);
  // It has flown from its station and does not start here.
  const far = apart(pirate, at);
  saveShipMotion(db, {
    ...motionOf(db, shipId)!,
    vx: ((pirate.x - at.x) / far) * SHIP_FLIGHT_SPEED.forward,
    vy: ((pirate.y - at.y) / far) * SHIP_FLIGHT_SPEED.forward,
  });
  db.stationPatrol.stationId.update({ ...row, ...left, stock: left.stock - 1 });
  factionAccount(ctx, stationId, -CAPTAIN_RULES.patrol);
  db.patrolShip.insert({
    ...{ shipId, stationId, stage: "coming", stageMicros: now },
    ...{ pirateShipId: pirate.shipId, helpedShipId: helped, aimAt: "" },
    ...{ stuckMicros: 0n, aloneMicros: 0n },
  });
}

/** Five times a second: how far it is with the pirate. */
function think(
  ctx: Context,
  row: Patrol,
  players: (systemId: string) => Players,
) {
  const { db } = ctx,
    { shipId } = row,
    now = nowOf(ctx),
    ship = motionOf(db, shipId);
  if (!ship) return void db.patrolShip.shipId.delete(shipId);
  if (!nearAudience(ctx, players(ship.systemId), ship)) return goHome(ctx, row);
  const near =
      row.stage === "home" &&
      !players(ship.systemId).all.some(
        (p) => apart(p, ship) < PATROL.lostSightM,
      ),
    aloneMicros = near ? row.aloneMicros || now : 0n;
  if (near && now - aloneMicros >= BigInt(PATROL.lostSightS) * SECOND)
    return goHome(ctx, row);

  const computerOnline = prefabPowerReady(ctx, shipId);
  const captain = db.pirateShip.shipId.find(row.pirateShipId),
    pirate = motionOf(db, row.pirateShipId),
    on = db.stationPatrol.stationId.find(row.stationId)?.on,
    fights =
      computerOnline && on && captain && pirate && captain.stage !== "beaten"
        ? {
            farM: apart(ship, pirate),
            threatens:
              captain.stage === "warning" || captain.stage === "attack",
          }
        : undefined,
    own = fightingParts(ctx, ship),
    seconds = (since: bigint) => Number(now - since) / 1e6;
  const stage: PatrolStage = isShipDestroyed(ctx, shipId)
      ? "beaten"
      : nextPatrolStage({
          stage: row.stage as PatrolStage,
          inStageS: seconds(row.stageMicros),
          stuckS: row.stuckMicros ? seconds(row.stuckMicros) : 0,
          guns: shareLeft(own, "gun"),
          mains: shareLeft(own, "main"),
          loaded: computerOnline && gunsLoaded(ctx, shipId),
          pirate: fights,
        }),
    // It may have found another victim meanwhile.
    helpedShipId =
      (fights?.threatens && captain?.targetShipId) || row.helpedShipId,
    aimAt =
      computerOnline && stage === "attack" && pirate
        ? (partToAimAt(
            fightingParts(ctx, pirate),
            ship,
            row.aimAt,
            helmsOf(ctx, pirate),
          )?.id ?? "")
        : "";
  if (
    stage !== row.stage ||
    helpedShipId !== row.helpedShipId ||
    aimAt !== row.aimAt ||
    aloneMicros !== row.aloneMicros
  )
    db.patrolShip.shipId.update({
      ...{ ...row, stage, helpedShipId, aimAt, aloneMicros },
      stageMicros: stage === row.stage ? row.stageMicros : now,
    });
  if (stage === "beaten")
    settleShipLoss(ctx, shipId, { causationId: "gave-up:" + shipId });
}
/** Out of sight it is back at its station, where it is mended. */
function goHome(ctx: Context, row: Patrol) {
  const { db } = ctx,
    now = nowOf(ctx),
    kept = db.stationPatrol.stationId.find(row.stationId);
  // Something still holds it: look again later.
  if (!removeShip(ctx, row.shipId))
    return void db.patrolShip.shipId.update({ ...row, aloneMicros: now });
  if (!kept) return;
  const { stock, stockMicros } = stockOf(kept, now);
  db.stationPatrol.stationId.update({
    ...{ ...kept, stockMicros },
    stock: Math.min(PATROL.ships, stock + 1),
  });
}
function clearWreck(
  ctx: Context,
  row: Patrol,
  players: (systemId: string) => Players,
) {
  slowWreck(ctx.db, row.shipId);
  if (nowOf(ctx) - row.stageMicros < PIRATES.wreckMicros) return;
  const ship = motionOf(ctx.db, row.shipId);
  if (
    !ship ||
    !players(ship.systemId).all.some((p) => apart(p, ship) < CAPTAIN.seesM)
  )
    removeShip(ctx, row.shipId);
}

/** For everybody aboard the ship that it helps. */
export function ownPatrolNotices(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (
    !actor?.shipId ||
    !ctx.db.patrolShip.count() ||
    ctx.db.evaBody.characterId.find(actor.id) ||
    ctx.db.stationVisit.characterId.find(actor.id)
  )
    return [];
  const receiverOnline = prefabPowerReady({ db: ctx.db }, actor.shipId);
  const here = visibleShipIds(ctx);
  return [...ctx.db.patrolShip.by_helped.filter(actor.shipId)]
    .filter(
      (row) =>
        here.includes(row.shipId) &&
        (row.stage === "beaten" ||
          (receiverOnline && prefabPowerReady({ db: ctx.db }, row.shipId))),
    )
    .map(({ shipId, stage, stageMicros }) => ({
      ...{ shipId, stage, stageMicros },
      name: ctx.db.ship.id.find(shipId)?.name ?? "",
    }));
}
