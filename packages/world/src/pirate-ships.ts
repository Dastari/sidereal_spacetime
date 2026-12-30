/**
 * Pirate ships with a computer captain (#1224, wiki `Design/Features/Proposed/Computer-Flown
 * Ships`). The captain only holds the controls: the physics, the fire control, the power and the
 * damage are those of every ship, and it knows only what a pilot in its place could see. A ship
 * comes out of the stock of its base while a player is near, and goes home when nobody is.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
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
import { prefabById } from "@sidereal/content/prefabs";
import { SHARED_SYSTEM_MAX_TOTAL_SHIPS } from "@sidereal/content/shared-system";
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import { ACUBENS } from "@sidereal/content/star-systems";
import { canNavigate, ROCK_ROOM_M } from "@sidereal/sim/autopilot";
import { shipToWorld } from "@sidereal/sim/eva";
import { compiledCruiseSpeed } from "@sidereal/sim/flight-definition";
import {
  planToShipMetres,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { componentFlightRole } from "@sidereal/sim/prefab-flight";
import {
  CAPTAIN,
  cruisesFrom,
  facePast,
  fleeSteering,
  holdsTrigger,
  nextCaptainStage,
  partToAimAt,
  patrolSteering,
  roundRocks,
  type CaptainStage,
  type TargetPart,
} from "@sidereal/sim/ship-captain";
import { mountSlotKey } from "@sidereal/sim/ship-mounts";
import { visibleShipIds } from "./shared-world-views";
import { activeCharacterFor } from "./active-character";
import { rockInCircle, rocksOnTheWay } from "./asteroid-fields";
import { isDead, isShipDestroyed } from "./combat-damage";
import type { resolveShipFlightDefinition } from "./construction-flight-resolver";
import { deleteRows, forgetMoments, shipRows } from "./developer-rows";
import { cratesOnGrid } from "./grid-storage";
import { levelAboard } from "./crew-level";
import { armCrewShip } from "./crew-ship-rounds";
import type world from "./index";
import { onPirateApproach } from "./pirate-passage";
import { REPLACEMENTS, stockAt } from "./pirate-loot";
export { stockAt } from "./pirate-loot";
import { needsPatrol, PIRATE_BASES, tooSmallFor } from "./pirate-bases";
import type { pirateBase, pirateShip } from "./pirate-tables";
import { helmMounts, isHelmBroken, isHelpless } from "./helm-damage";
import { installPrefabShip, prepareShipDesign } from "./prefab-ship-authority";
import { settleShipLoss } from "./ship-lost";
import { forgetShipParts } from "./ship-parts-kept";
import { shipPrefabBinding, type ShipPrefabBinding } from "./ship-logic";
import {
  shipMotionOf,
  shipMotionsIn,
  shipPlacesIn,
  type ShipMotionRow,
} from "./ship-motion";
import {
  fireAtPart,
  gunsLoaded,
  readShipArmament,
} from "./ship-mount-activation";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

import { saveShipMotion } from "./ship-place";
import { prefabPowerReady } from "./ship-power";
import { isShipLockedInTransit } from "./transit-gate";
import { periodStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Definition = ReturnType<typeof resolveShipFlightDefinition>;
type Captain = Infer<typeof pirateShip.rowType>;
type BaseRow = Infer<typeof pirateBase.rowType>;
type Fix = { x: number; y: number };

export { PIRATE_BASES };
export const PIRATES = {
  ...REPLACEMENTS,
  /** It warns and fights this far from the middle, and follows a fight a little further. */
  areaM: 900,
  followM: 300,
  gateM: 900,
  stationM: 1000,
  /** A player this near to the middle brings it out, and nobody may be near the place itself. */
  callM: 1500,
  outOfSightM: 1000,
  /** Nobody this near for so long: it goes home. A ship that flees is gone sooner. */
  aloneM: 2000,
  aloneMicros: 60_000_000n,
  lostSightM: 1000,
  lostSightMicros: 10_000_000n,
  wreckMicros: 1_800_000_000n,
  /** So long after one has given up or fled no other comes: whoever beat it can search the wreck. */
  restMicros: 600_000_000n,
} as const;
const SECOND = 1_000_000n,
  LOOK = 200_000n;
/** Where a base is. Undefined: there is none, or its station is not there or has no patrol. */
function baseOf(db: Context["db"], id: string) {
  const base = PIRATE_BASES.find((b) => b.id === id);
  if (!base?.station) return base;
  const host = db.stationPlanHost.stationId.find(base.station);
  return host && host.stage !== "off" && host.systemId === base.systemId
    ? { ...base, x: host.x + base.x, y: host.y + base.y }
    : undefined;
}
const agoText = (micros: bigint) => {
  const minutes = Number(micros / 60_000_000n);
  return minutes < 60
    ? `${Math.max(1, minutes)} min ago`
    : minutes < 2880
      ? `${Math.round(minutes / 60)} h ago`
      : `${Math.floor(minutes / 1440)} days ago`;
};
/** For screens and rumours (#1783): where a base is that sends ships now, and its figures in words. Never
 * give a player the place. Undefined: there is none at this moment. */
export function pirateNews(db: Context["db"], id: string, now: bigint) {
  const row = db.pirateBase?.id.find(id),
    base = row?.on ? baseOf(db, id) : undefined;
  if (!row || !base || (base.station && !patrolOn(db, base.station)))
    return undefined;
  const own = [...db.pirateShip.iter()].filter((s) => s.baseId === id),
    out = own.some((s) => s.stage !== "beaten"),
    // The rest begins when one has fled, and is as long as this.
    fled = row.restMicros ? row.restMicros - PIRATES.restMicros : 0n,
    last = own.reduce((a, s) => (s.stageMicros > a ? s.stageMicros : a), fled);
  return {
    ...{ systemId: base.systemId, x: base.x, y: base.y },
    words: {
      ships: String(row.ships),
      seen: out ? "Now" : last ? agoText(now - last) : "Not lately",
    } as Readonly<Record<string, string>>,
  };
}
export const apart = (a: Fix, b: Fix) => Math.hypot(a.x - b.x, a.y - b.y);

export function setPirateBase(
  ctx: Context,
  args: { operationId: string; baseId: string; on: boolean; ships: number },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-pirate-base",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const base = PIRATE_BASES.find((b) => b.id === args.baseId),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!base) throw new SenderError("No such base");
  if (args.on && needsPatrol(base) && !patrolOn(db, base.station!))
    throw new SenderError("Turn on the patrol of its station first");
  if (!Number.isInteger(args.ships) || args.ships < 1 || args.ships > 5)
    throw new SenderError("1 to 5 ships at once");
  const { on, ships } = args,
    old = db.pirateBase.id.find(base.id),
    row = {
      ...{ id: base.id, on, ships },
      ...(old && old.ships === ships
        ? stockAt(old, now)
        : { stock: ships + PIRATES.spare, stockMicros: now }),
      restMicros: old?.restMicros ?? 0n,
      loot: old?.loot ?? 0,
      gearMisses: old?.gearMisses ?? 0,
    };
  if (old) db.pirateBase.id.update(row);
  else db.pirateBase.insert(row);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(row),
    createdMicros: now,
  });
}

const patrolOn = (db: Context["db"], stationId: string) =>
  !!db.stationPatrol.stationId.find(stationId)?.on;
/** A patrol has told it to stop and shoots at it: no cargo is worth that. */
const isDrivenOff = (db: Context["db"], shipId: string) =>
  [...db.patrolShip.by_pirate.filter(shipId)].some((p) => p.stage === "attack");

/** Ships with somebody alive aboard, and people outside. Read at most once in a step. */
export function playersIn(ctx: Context, systemId: string) {
  const { db } = ctx,
    ships: ShipMotionRow[] = [],
    all: Fix[] = [];
  for (const ship of shipMotionsIn<ShipMotionRow>(db, systemId))
    for (const person of db.character.by_ship.filter(ship.shipId))
      if (person.connected && !isDead(ctx, person.id)) {
        all.push(ship);
        if (!db.evaBody.characterId.find(person.id)) {
          ships.push(ship);
          break;
        }
      }
  for (const body of db.evaBody.iter())
    if (
      body.systemId === systemId &&
      db.character.id.find(body.characterId)?.connected &&
      !isDead(ctx, body.characterId)
    )
      all.push(body);
  return { ships, all, reach: new Map<string, number>() };
}
export type Players = ReturnType<typeof playersIn>;

/** Whoever is here is left alone: a gate with its depot, and every station. */
function quietPlace(
  db: Context["db"],
  systemId: string,
  at: Fix,
  traffic?: { shipId: string; shotFirst: boolean },
) {
  if (apart(at, ACUBENS.gate) < PIRATES.gateM) return true;
  for (const gate of db.transitGateStructure.by_system.filter(systemId))
    if (apart(at, gate) < PIRATES.gateM) return true;
  for (const host of db.stationPlanHost.by_system.filter(systemId))
    if (host.stage !== "off" && apart(at, host) < PIRATES.stationM) {
      if (!traffic || host.stationId !== "nelcynda") return true;
      if (
        !traffic.shotFirst &&
        onPirateApproach(db, { ...at, systemId, shipId: traffic.shipId })
      )
        return true;
    }
  return false;
}

const AMMO = new Set(SHIP_AMMO_DEFINITIONS.map(({ id }) => id));
/** Goods on its cargo grid. Its own rounds are none. */
function carriesCargo({ db }: Context, shipId: string) {
  for (const { container } of cratesOnGrid(db, shipId))
    for (const item of db.inventoryItem.by_container.filter(container.id))
      if (item.quantity > 0 && !AMMO.has(item.definitionId)) return true;
  return false;
}

/** Supply ships with their goods still aboard (#1441). To a pirate they are ships like any other. */
function supplyShips(db: Context["db"], systemId: string) {
  const found = new Map<string, ShipMotionRow>();
  if (db.freighter.count() === 0n) return found;
  for (const { shipId, stage } of db.freighter.iter()) {
    if (stage !== "hauling" && stage !== "fleeing" && stage !== "adrift")
      continue;
    const ship = shipMotionOf<ShipMotionRow>(db, shipId);
    if (ship?.systemId === systemId) found.set(shipId, ship);
  }
  return found;
}

type Places = ReadonlyMap<string, readonly [number, number]>;
const places = new WeakMap<ShipPrefabBinding, Places>();
/** The middle of every part, in the ship's own frame. */
function placesOf(binding: ShipPrefabBinding): Places {
  let found = places.get(binding);
  if (!found) {
    const local = planToShipMetres(binding.doc);
    found = new Map(
      prefabShipObjects(binding.doc, binding.catalog).map(
        ({ id, min, max }) => [
          id,
          local([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2]),
        ],
      ),
    );
    places.set(binding, found);
  }
  return found;
}
/** What a ship fights and flies with, and how much of it works. */
export function fightingParts(ctx: Context, ship: ShipMotionRow) {
  const { shipId } = ship,
    rig = readShipArmament(ctx, shipId),
    binding = shipPrefabBinding(ctx.db, shipId);
  if (!rig || !binding) return [];
  const middle = placesOf(binding),
    guns = new Set(
      rig.arcs
        .filter((a) => a.category === "weapon" && a.rangeM > 0)
        .map((a) => a.mount),
    );
  return rig.mounts.flatMap((mount) => {
    const spec = binding.catalog.get(rig.installed(mount.id)?.id ?? ""),
      gun = guns.has(mount.id) && !!rig.installed(mount.id)?.weapon,
      main = !!spec && componentFlightRole(spec, "face") === "actuator";
    if (!gun && !main) return [];
    const id = "mount:" + mount.id,
      [x, y] = shipToWorld(ship, middle.get(id) ?? [0, 0]),
      hp = ctx.db.shipComponentDamage.id.find(`${shipId}|${id}`)?.hp;
    return [
      {
        ...{ id, x, y },
        kind: gun ? ("gun" as const) : ("main" as const),
        works: hp === undefined || hp > 0,
        weight: gun ? 1 : spec!.thrustN!,
      },
    ];
  }) satisfies (TargetPart & { weight: number })[];
}
/** The helms of a ship, where the captain spares it. */
export function helmsOf(ctx: Context, ship: ShipMotionRow): Fix[] {
  const binding = shipPrefabBinding(ctx.db, ship.shipId);
  if (!binding) return [];
  return helmMounts(binding.doc).flatMap((id) => {
    const at = placesOf(binding).get(id);
    if (!at) return [];
    const [x, y] = shipToWorld(ship, at);
    return [{ x, y }];
  });
}
/** Share of its main thrust that still works. */
export const mainsLeft = (ctx: Context, ship: ShipMotionRow) =>
  shareLeft(fightingParts(ctx, ship), "main");
export function shareLeft(
  parts: ReturnType<typeof fightingParts>,
  kind: TargetPart["kind"],
) {
  let all = 0,
    left = 0;
  for (const p of parts) {
    if (p.kind !== kind) continue;
    all += p.weight;
    if (p.works) left += p.weight;
  }
  return all ? left / all : 0;
}

/** Everything of one step, for the physics. Undefined: no captain is flying. */
export function captainsAtTheHelm(ctx: Context) {
  const { db } = ctx,
    captains = new Map<string, Captain>();
  if (db.pirateShip.count() > 0n)
    for (const row of db.pirateShip.iter())
      if (row.stage !== "beaten") captains.set(row.shipId, row);
  if (!captains.size) return undefined;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  return {
    ordered: (shipId: string) => captains.has(shipId),
    powerLost(shipId: string) {
      const row = captains.get(shipId);
      if (row && !row.stuckMicros)
        db.pirateShip.shipId.update({
          ...row,
          stuckMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
    },
    steer(ship: ShipMotionRow, definition: Definition) {
      const row = captains.get(ship.shipId),
        base = row && baseOf(db, row.baseId);
      if (!row || !base) return;
      const envelope = flownEnvelope(db, ship.shipId, definition);
      if (!!envelope === row.stuckMicros > 0n)
        db.pirateShip.shipId.update({
          ...row,
          stuckMicros: envelope ? 0n : now,
        });
      if (!envelope) return;
      const wide = shipPrefabBinding(db, ship.shipId)?.eva.radiusM ?? 30,
        rocks = (goal: Fix, beside: number) => [
          ...stationCircles(db, ship.systemId),
          ...rocksOnTheWay(
            ...([db, ship.systemId, ship, goal, CAPTAIN.seesM] as const),
            beside + ROCK_ROOM_M,
          ),
        ],
        round = (goal: Fix) => roundRocks(ship, goal, rocks(goal, wide), wide);
      if (row.stage === "leaving")
        return fleeSteering(ship, fledFrom(db, row), envelope, round);
      const target = row.targetShipId
        ? shipMotionOf<ShipMotionRow>(db, row.targetShipId)
        : undefined;
      if (!target) return patrolSteering(ship, base, envelope, round);
      // On patrol with a target it comes nearer, to where it can speak.
      const warns = row.stage !== "attack";
      const style = fightingStyle(base.prefabId);
      if (!warns) {
        const order = shieldOrder(
          ctx,
          ship,
          target,
          envelope,
          row.stageMicros,
          style,
        );
        if (order) return order;
      }
      return facePast(
        ship,
        target,
        warns ? target : aimOf(db, row, target),
        warns ? CAPTAIN.warnM : style.range,
        envelope,
        [
          ...rocks(target, wide + CAPTAIN.warnM / 2),
          ...hullsBetween(db, ship, target),
        ],
        wide,
      );
    },
  };
}
/** Wrecks and other ships that lie still near the line between two ships. No gun of a captain fires past
 * them, so it flies round them as round rocks. */
export function hullsBetween(
  db: Context["db"],
  ship: ShipMotionRow,
  target: ShipMotionRow,
) {
  const far = apart(ship, target);
  return [...shipMotionsIn<ShipMotionRow>(db, ship.systemId)].flatMap((o) =>
    o.shipId === ship.shipId ||
    o.shipId === target.shipId ||
    Math.hypot(o.vx, o.vy) > 1 ||
    apart(o, ship) > Math.min(far, CAPTAIN.seesM) ||
    apart(o, target) > far
      ? []
      : [
          {
            ...{ x: o.x, y: o.y },
            radius: shipPrefabBinding(db, o.shipId)?.eva.radiusM ?? 20,
          },
        ],
  );
}
/** What a ship can do with a computer at its helm. Undefined: it cannot fly now. */
export function flownEnvelope(
  db: Context["db"],
  shipId: string,
  definition: Definition,
) {
  if (definition.status !== "ready" || !prefabPowerReady({ db }, shipId))
    return;
  const { computer, envelope, actuators } = definition,
    able = { ...envelope, cruiseSpeed: compiledCruiseSpeed(actuators) };
  return computer.installed &&
    computer.powered &&
    canNavigate(able) &&
    !isHelmBroken(db, shipId)
    ? able
    : undefined;
}
/** Whom it flees from. */
const fledFrom = (db: Context["db"], row: Captain): Fix =>
  (row.targetShipId
    ? shipMotionOf<ShipMotionRow>(db, row.targetShipId)
    : undefined) ??
  baseOf(db, row.baseId) ??
  ACUBENS.gate;
/** For the power of the ship: guns and shields rest in cruise. */
export function captainCruises(db: Context["db"], row: Captain) {
  const ship =
    row.stage === "leaving"
      ? shipMotionOf<ShipMotionRow>(db, row.shipId)
      : undefined;
  return !!ship && cruisesFrom(ship, fledFrom(db, row));
}
export function aimOf(
  db: Context["db"],
  row: { aimAt: string },
  target: ShipMotionRow,
): Fix {
  const binding = shipPrefabBinding(db, target.shipId),
    local = binding && placesOf(binding).get(row.aimAt);
  if (!local) return target;
  const [x, y] = shipToWorld(target, local);
  return { x, y };
}

/** Once per world step, after the physics. */
export function stepPirates(ctx: Context, previous: bigint | undefined) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (db.pirateBase.count() === 0n) return;
  const look = periodStarts(previous, now, LOOK),
    second = periodStarts(previous, now, SECOND);
  const seen = new Map<string, Players>(),
    players = (systemId: string) => {
      const known = seen.get(systemId) ?? playersIn(ctx, systemId);
      seen.set(systemId, known);
      return known;
    };
  for (const row of [...db.pirateShip.iter()]) {
    if (row.stage === "beaten") {
      if (second) clearWreck(ctx, row, players);
    } else if (look) think(ctx, row, players);
    const at = db.pirateShip.shipId.find(row.shipId);
    // Who cannot steer cannot fire: the rule of every helm.
    if (at?.stage !== "attack" || at.stuckMicros) continue;
    const style = fightingStyle(baseOf(db, at.baseId)?.prefabId);
    if (
      !at.aimAt ||
      !holdsTrigger(
        Number(now - at.stageMicros) / 1e6,
        style.burst,
        style.pause,
      )
    )
      continue;
    const target = shipMotionOf<ShipMotionRow>(db, at.targetShipId),
      ship = shipMotionOf<ShipMotionRow>(db, at.shipId);
    if (
      target &&
      ship &&
      prefabPowerReady(ctx, ship.shipId) &&
      apart(ship, target) <= CAPTAIN.seesM &&
      shipIdentifies(ctx, ship.shipId, target.shipId) &&
      !isShipDestroyed(ctx, target.shipId) &&
      (at.laneShooters.includes(target.shipId) || !onPirateApproach(db, target))
    )
      fireAtPart(ctx, ship, target.shipId, aimOf(db, at, target));
  }
  if (second)
    for (const row of [...db.pirateBase.iter()])
      if (row.on) sendShip(ctx, row, players);
}

/** Five times a second: whom it deals with, and what it does next. */
function think(
  ctx: Context,
  row: Captain,
  players: (systemId: string) => Players,
) {
  const { db } = ctx,
    { shipId } = row,
    now = ctx.timestamp.microsSinceUnixEpoch,
    base = baseOf(db, row.baseId),
    ship = shipMotionOf<ShipMotionRow>(db, shipId);
  if (!ship) return void db.pirateShip.shipId.delete(shipId);
  // Its station is gone.
  if (!base) return goHome(ctx, row);
  const audience = players(ship.systemId);
  if (!nearAudience(ctx, audience, ship)) return goHome(ctx, row);
  const { ships: crewed, all } = audience,
    loaded = supplyShips(db, ship.systemId),
    ships = [...crewed, ...loaded.values()],
    leaving = row.stage === "leaving",
    near = leaving ? PIRATES.lostSightM : PIRATES.aloneM,
    alone = !all.some((p) => apart(p, ship) < near),
    aloneMicros = alone ? row.aloneMicros || now : 0n;
  if (
    alone &&
    now - aloneMicros >=
      (leaving ? PIRATES.lostSightMicros : PIRATES.aloneMicros)
  )
    return goHome(ctx, row);

  const laneShooters = row.laneShooters.filter((id) => {
    const other = shipMotionOf<ShipMotionRow>(db, id);
    return other && onPirateApproach(db, other);
  });
  const computerOnline = prefabPowerReady(ctx, shipId);
  const hits = db.shipDefense.shipId.find(shipId),
    shooter = hits && hits.untilMicros > now ? hits.attacker : "",
    fights = row.stage === "attack" || row.stage === "warning";
  const parts = new Map<string, ReturnType<typeof fightingParts>>();
  const candidates = computerOnline
    ? ships.flatMap((other) => {
        const id = other.shipId,
          far = apart(ship, other),
          current = fights && id === row.targetShipId,
          shotFirst = id === shooter || laneShooters.includes(id);
        if (
          id === shipId ||
          apart(other, base) >
            PIRATES.areaM + (current || shotFirst ? PIRATES.followM : 0) ||
          quietPlace(db, ship.systemId, other, { shipId: id, shotFirst }) ||
          isShipLockedInTransit(db, id) ||
          isShipDestroyed(ctx, id) ||
          // That is enough.
          isHelpless(db, id) ||
          !shipIdentifies(ctx, shipId, id) ||
          // One demand per victim. A wingman is free to intercept another
          // ship, or answer its own attacker.
          (!shotFirst &&
            [...db.pirateShip.by_target.filter(id)].some(
              (p) =>
                p.shipId !== shipId &&
                (p.stage === "warning" || p.stage === "attack"),
            ))
        )
          return [];
        const spared =
          !shotFirst &&
          !loaded.has(id) &&
          ((levelAboard(ctx, id) ?? 0) < (base.fromLevel ?? 0) ||
            tooSmallFor(base, shipPrefabBinding(db, id)?.doc.sizeClass));
        const cargo = loaded.has(id) || carriesCargo(ctx, id);
        if (!cargo && !shotFirst) return [];
        const theirs = fightingParts(ctx, other);
        if (!theirs.some((p) => p.works)) return [];
        parts.set(id, theirs);
        // A supply ship hears it from afar: nobody aboard has to see who speaks.
        const inSight = far <= CAPTAIN.seesM || loaded.has(id);
        // It does not follow a ship that it spares.
        if (spared && !inSight) return [];
        const rank = (shotFirst ? 0 : spared ? 4 : 2) + (current ? 0 : 1);
        return [{ id, far, cargo, shotFirst, inSight, spared, rank }];
      })
    : [];
  candidates.sort((a, b) => a.rank - b.rank || a.far - b.far);
  const target = candidates[0],
    own = fightingParts(ctx, ship);
  const seconds = (since: bigint) => Number(now - since) / 1e6;
  const same = target?.id === row.targetShipId;
  const stage = isShipDestroyed(ctx, shipId)
    ? "beaten"
    : nextCaptainStage(
        {
          // Another ship gets a warning of its own.
          stage:
            fights && target && !same ? "patrol" : (row.stage as CaptainStage),
          inStageS: seconds(row.stageMicros),
          stuckS: row.stuckMicros ? seconds(row.stuckMicros) : 0,
          guns: shareLeft(own, "gun"),
          mains: shareLeft(own, "main"),
          loaded: computerOnline && gunsLoaded(ctx, shipId),
          recalled:
            !db.pirateBase.id.find(row.baseId)?.on ||
            isDrivenOff(db, shipId) ||
            (row.stage === "attack" && seconds(row.stageMicros) >= rules.chase),
          target,
        },
        row.warningS,
        rules.withdraw,
      );
  // It flees from the one it fought last, and that one reads that it is beaten.
  const targetShipId =
      stage === "leaving" || stage === "beaten"
        ? // Whom it only came nearer to never heard of it.
          (row.stage !== "patrol" && row.targetShipId) || shooter
        : (target?.id ?? ""),
    aimAt =
      computerOnline && stage === "attack"
        ? (partToAimAt(
            parts.get(targetShipId)!,
            ship,
            same ? row.aimAt : "",
            helmsOf(
              ctx,
              ships.find((s) => s.shipId === targetShipId)!,
            ),
          )?.id ?? "")
        : "",
    stageMicros =
      stage === row.stage && targetShipId === row.targetShipId
        ? row.stageMicros
        : now;
  if (
    stage !== row.stage ||
    targetShipId !== row.targetShipId ||
    aimAt !== row.aimAt ||
    laneShooters.length !== row.laneShooters.length ||
    aloneMicros !== row.aloneMicros
  ) {
    // A new demand fixes the deadline for the whole crew, even across a
    // change at the helm. Supply ships keep their existing warning.
    let warningS = row.warningS;
    if (stage === "warning" && (row.stage !== "warning" || !same)) {
      const level = levelAboard(ctx, targetShipId);
      warningS =
        level === undefined
          ? CAPTAIN.warningS
          : rules.warning +
            (level <= CAPTAIN.mildLevel ? rules.rookieExtra : 0);
    }
    db.pirateShip.shipId.update({
      ...row,
      warningS,
      ...{ stage, targetShipId, aimAt, stageMicros, aloneMicros, laneShooters },
    });
  }
  // Without a reactor the last hit has settled it already.
  if (stage === "beaten" && row.stage !== "beaten")
    settleShipLoss(ctx, shipId, { causationId: "gave-up:" + shipId });
}

/** A ship from the stock, when a player comes near and nobody would see it appear. */
function sendShip(
  ctx: Context,
  row: BaseRow,
  players: (systemId: string) => Players,
) {
  const { db } = ctx,
    base = baseOf(db, row.id),
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!base || (needsPatrol(base) && !patrolOn(db, base.station!))) return;
  if (now < row.restMicros) return;
  let out = 0;
  for (const ship of db.pirateShip.iter())
    if (
      ship.baseId === row.id &&
      (ship.stage !== "beaten" || now - ship.stageMicros < PIRATES.restMicros)
    )
      out++;
  const left = stockAt(row, now);
  if (out >= row.ships || left.stock < 1) return;
  const { all } = players(base.systemId);
  if (
    !all.some((p) => apart(p, base) < PIRATES.callM) ||
    !roomForTraffic(db, base.systemId)
  )
    return;
  if (shipPlacesIn(db, base.systemId) >= SHARED_SYSTEM_MAX_TOTAL_SHIPS - 6)
    return;
  // Round the area, the place that is farthest from everybody.
  const others = [...shipMotionsIn(db, base.systemId), ...all];
  let best: (Fix & { far: number }) | undefined;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2,
      at = {
        x: base.x + Math.cos(a) * PIRATES.callM,
        y: base.y + Math.sin(a) * PIRATES.callM,
      },
      far = Math.min(...others.map((o) => apart(o, at)));
    if (
      far >= PIRATES.outOfSightM &&
      far > (best?.far ?? 0) &&
      nearAudience(ctx, players(base.systemId), at) &&
      !quietPlace(db, base.systemId, at) &&
      !rockInCircle(db, base.systemId, at, 60)
    )
      best = { ...at, far };
  }
  const design = prefabById(base.prefabId);
  // The world step sends the ship: the work for its design is spread over the seconds before.
  if (!best || !design || !prepareShipDesign(design.id)) return;
  const { x, y } = best;
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: base.prefabId,
      name: shipName(design),
      pose: {
        ...{ kind: "at", systemId: base.systemId, x, y },
        heading: Math.atan2(x - base.x, base.y - y),
      },
    },
    { boardActor: false, unowned: true },
  );
  armCrewShip(ctx, shipId, true);
  db.pirateBase.id.update({ ...row, ...left, stock: left.stock - 1 });
  db.pirateShip.insert({
    laneShooters: [],
    warningS: CAPTAIN.warningS,
    ...{ shipId, baseId: row.id, stage: "patrol", stageMicros: now },
    ...{ targetShipId: "", aimAt: "", stuckMicros: 0n, aloneMicros: 0n },
  });
}

/** Whole ships go back into the stock. A damaged one is used for spare parts. */
function goHome(ctx: Context, row: Captain) {
  const { db } = ctx,
    { shipId } = row,
    whole =
      ![...db.shipComponentDamage.by_ship.filter(shipId)].some(
        (d) => d.hp < d.maxHp,
      ) && ![...db.shipVoxelDamage.by_ship.filter(shipId)].length,
    base = db.pirateBase.id.find(row.baseId);
  if (!takeAway(ctx, row) || !base) return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    { stock, stockMicros } = stockAt(base, now);
  // Whoever drove one off has some peace.
  const restMicros =
    row.stage === "leaving" ? now + PIRATES.restMicros : base.restMicros;
  if (whole || restMicros !== base.restMicros)
    db.pirateBase.id.update({
      ...{ ...base, restMicros, stockMicros },
      stock: whole && stock < base.ships + PIRATES.spare ? stock + 1 : stock,
    });
}
function clearWreck(
  ctx: Context,
  row: Captain,
  players: (systemId: string) => Players,
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  slowWreck(ctx.db, row.shipId);
  if (now - row.stageMicros < PIRATES.wreckMicros) return;
  const ship = shipMotionOf<ShipMotionRow>(ctx.db, row.shipId);
  if (
    ship &&
    players(ship.systemId).all.some((p) => apart(p, ship) < CAPTAIN.seesM)
  )
    return;
  takeAway(ctx, row);
}
function takeAway(ctx: Context, row: Captain) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (removeShip(ctx, row.shipId)) return true;
  // Look again after a minute, not at every step.
  ctx.db.pirateShip.shipId.update(
    row.stage === "beaten"
      ? { ...row, stageMicros: now - PIRATES.wreckMicros + 60_000_000n }
      : { ...row, aloneMicros: now },
  );
  return false;
}
/** Once a second: a hull that nobody flies any more loses its way, so that it stays near what fell out of
 * it. It drifts less than a hundred metres. */
export function slowWreck(db: Context["db"], shipId: string) {
  const at = shipMotionOf<ShipMotionRow>(db, shipId);
  if (!at || (!at.vx && !at.vy)) return;
  const keep = Math.hypot(at.vx, at.vy) < 0.5 ? 0 : 0.65;
  saveShipMotion(db, { ...at, vx: at.vx * keep, vy: at.vy * keep });
}
/** A ship of the computer's out of the world, with everything that belongs to it. False: something
 * still holds it. */
export function removeShip(ctx: Context, shipId: string) {
  const { db } = ctx;
  for (const links of [
    db.shipDockingLink.by_ship_a.filter(shipId),
    db.shipDockingLink.by_ship_b.filter(shipId),
    db.character.by_ship.filter(shipId),
    db.evaBody.by_anchor.filter(shipId),
  ])
    for (const _ of links) return false;
  const mounts = readShipArmament(ctx, shipId)?.mounts ?? [];
  let rows;
  try {
    // It only reads, and refuses a ship in which somebody has left something.
    ({ rows } = shipRows(ctx, shipId));
  } catch {
    return false;
  }
  forgetMoments(ctx, shipId);
  deleteRows(ctx, rows);
  forgetShipParts(db, shipId);
  // Rounds and charge are counted by gun and name no ship.
  for (const mount of mounts) {
    const slot = mountSlotKey(shipId, mount.id);
    db.shipReserve.key.delete(slot);
    db.shipWeaponCharge.key.delete(slot);
    for (const spent of [...db.shipAmmoSpent.by_slot.filter(slot)])
      db.shipAmmoSpent.key.delete(spent.key);
  }
  return true;
}

/** For everybody aboard the ship it deals with. Where it is, only the scanner says. */
export function ownPirateNotices(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.shipId) return [];
  if (
    !ctx.db.pirateShip.count() ||
    ctx.db.evaBody.characterId.find(actor.id) ||
    ctx.db.stationVisit.characterId.find(actor.id)
  )
    return [];
  const receiverOnline = prefabPowerReady({ db: ctx.db }, actor.shipId);
  const here = new Set(visibleShipIds(ctx));
  // A freighter can identify the robber to a nearby witness. A distant
  // scanner gets only the caller's anonymous echo in ownFlightCalls.
  const calls = receiverOnline
    ? [...ctx.db.freighter.iter()].flatMap((row) =>
        row.stage !== "beaten" &&
        here.has(row.shipId) &&
        prefabPowerReady({ db: ctx.db }, row.shipId)
          ? [...ctx.db.pirateShip.by_target.filter(row.shipId)]
              .filter((p) => p.stage === "attack" && here.has(p.shipId))
              .map((p) => ({ ...p, stage: "hunting" }))
          : [],
      )
    : [];
  // One that only comes nearer has not said a word yet.
  const own = [...ctx.db.pirateShip.by_target.filter(actor.shipId)].filter(
    ({ stage, shipId }) =>
      stage !== "patrol" &&
      here.has(shipId) &&
      (stage === "beaten" ||
        (receiverOnline && prefabPowerReady({ db: ctx.db }, shipId))),
  );
  return [...own, ...calls].map(
    ({ shipId, baseId, stage, stageMicros, warningS }) => {
      const base = PIRATE_BASES.find((b) => b.id === baseId);
      return {
        ...{ shipId, stage, stageMicros },
        fromLevel: base?.fromLevel ?? 0,
        tooSmall:
          stage === "watching" &&
          !!base &&
          tooSmallFor(
            base,
            shipPrefabBinding(ctx.db, actor.shipId)?.doc.sizeClass,
          ),
        name: ctx.db.ship.id.find(shipId)?.name ?? "",
        attackMicros:
          stage === "warning"
            ? stageMicros + BigInt(warningS) * SECOND
            : stageMicros,
      };
    },
  );
}
