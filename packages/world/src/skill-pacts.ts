/**
 * Two ships that work together through a skill (#1465): one pilot offers it, the pilot of the other
 * ship accepts, and it ends when they part. Nobody is ever joined without saying yes.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { abilityOf } from "@sidereal/sim/abilities";
import { isJumpDriveActivePhase } from "@sidereal/sim/jump-drive";
import { POWER_HELP, SHIP_WITHOUT_POWER } from "@sidereal/sim/power-help";
import {
  CONVOY,
  DRONE_FOREMAN,
  OVERCHARGE,
  PARTING_SHOT,
  UMBRELLA,
  abilityKey,
  hasTalent,
  jumpKeepsGuns,
  setWait,
  showCue,
} from "./ability-state";
import { activeCharacterFor } from "./active-character";
import { isDead } from "./combat-damage";
import { lendHolds } from "./drone-foreman";
import {
  CONVOY_GAP_M,
  shipRadiusOf,
  startShipJump,
  type RequestShipJumpDriveArgs,
} from "./jump-drive";
import { visibleShipIds } from "./shared-world-views";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { prefabPowerReady } from "./ship-power";
import { stepStarts } from "./world-clock";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type AnyDb = Context["db"] | ReadContext["db"];
type PactRow = NonNullable<
  ReturnType<Context["db"]["skillPact"]["key"]["find"]>
>;

/** How near the ships have to be for the offer, and how far they may drift apart after it. */
export const PACT_REACH_M: Readonly<
  Record<string, { offer: number; holds: number }>
> = {
  [CONVOY]: {
    offer: ABILITY_RULES.convoyReachM,
    holds: ABILITY_RULES.convoyReachM * 2,
  },
  [UMBRELLA]: {
    offer: ABILITY_RULES.umbrellaReachM,
    holds: ABILITY_RULES.umbrellaReachM * 2,
  },
};

/** The ship somebody flies now. */
export function flownShip(db: AnyDb, characterId: string) {
  const shipId = db.character.id.find(characterId)?.shipId ?? "";
  return shipId && db.station.shipId.find(shipId)?.occupantId === characterId
    ? shipId
    : "";
}
/** Metres between two ships of one system. */
export function shipsApartM(db: AnyDb, a: string, b: string) {
  const from = shipMotionOf<ShipMotionRow>(db, a),
    to = shipMotionOf<ShipMotionRow>(db, b);
  return from && to && from.systemId === to.systemId
    ? Math.hypot(from.x - to.x, from.y - to.y)
    : Infinity;
}

export const pactsOf = (
  db: Partial<Pick<AnyDb, "skillPact">>,
  kind: string,
  shipId: string,
) =>
  db.skillPact?.count()
    ? [...db.skillPact.by_ship.filter(shipId)].filter((p) => p.kind === kind)
    : [];

function shipComputerOffline(ctx: Context, shipId: string) {
  return (
    !prefabPowerReady({ db: ctx.db }, shipId) &&
    (!ctx.db.shipSystemsDirty?.shipId.find(shipId) ||
      !ctx.db.shipPowerState?.shipId.find(shipId)?.corePowered)
  );
}

/** Somebody took the offer of a pilot beside them. */
export function join(
  ctx: Context,
  kind: string,
  giver: { id: string },
  actor: { id: string },
) {
  const shipId = flownShip(ctx.db, giver.id),
    otherShipId = flownShip(ctx.db, actor.id);
  if (!otherShipId) throw new SenderError("Occupy the helm first");
  if (shipComputerOffline(ctx, otherShipId))
    throw new SenderError(`${SHIP_WITHOUT_POWER}. ${POWER_HELP}`);
  if (!shipId || shipComputerOffline(ctx, shipId))
    throw new SenderError("Their ship computer is offline");
  if (shipsApartM(ctx.db, shipId, otherShipId) > PACT_REACH_M[kind]!.offer)
    throw new SenderError("They are too far away");
  // One umbrella covers one ship.
  if (kind === UMBRELLA) leaveAll(ctx, kind, shipId);
  // Nobody follows two leaders.
  for (const old of [...ctx.db.skillPact.by_other.filter(otherShipId)])
    if (old.kind === kind) ctx.db.skillPact.key.delete(old.key);
  ctx.db.skillPact.insert({
    key: JSON.stringify([kind, shipId, otherShipId]),
    kind,
    shipId,
    otherShipId,
    characterId: giver.id,
    otherId: actor.id,
    note: "",
    used: false,
  });
}
export function leaveAll(ctx: Context, kind: string, shipId: string) {
  let left = 0;
  for (const pact of pactsOf(ctx.db, kind, shipId))
    if (ctx.db.skillPact.key.delete(pact.key)) left++;
  return left;
}

/** The ships of a convoy, its leader first. */
export function convoyOf(db: AnyDb, shipId: string) {
  if (!db.skillPact?.count()) return [];
  const led = pactsOf(db, CONVOY, shipId),
    lead = led.length
      ? shipId
      : [...db.skillPact.by_other.filter(shipId)].find((p) => p.kind === CONVOY)
          ?.shipId;
  return lead
    ? [lead, ...pactsOf(db, CONVOY, lead).map((p) => p.otherShipId)]
    : [];
}
/** The leader starts a jump: every ship with them starts its own, to a place beside theirs. A ship
 * whose own rules forbid the jump stays, and both pilots read why. */
export function jumpTogether(ctx: Context, args: RequestShipJumpDriveArgs) {
  const lead = ctx.db.shipJumpDrive.shipId.find(args.shipId),
    from = shipMotionOf<ShipMotionRow>(ctx.db, args.shipId);
  if (!lead || !from) return;
  const placed = [
    { x: 0, y: 0, radiusM: shipRadiusOf(ctx.db, args.shipId) + CONVOY_GAP_M },
  ];
  for (const pact of pactsOf(ctx.db, CONVOY, args.shipId)) {
    const pilot = ctx.db.character.id.find(pact.otherId),
      at = shipMotionOf<ShipMotionRow>(ctx.db, pact.otherShipId);
    if (!pilot || !at || pact.used) continue;
    // As they fly now. All come out with one heading, so hulls that are very near get more space.
    const radiusM = shipRadiusOf(ctx.db, pact.otherShipId),
      angle = Math.atan2(at.y - from.y, at.x - from.x),
      way = { x: Math.cos(angle), y: Math.sin(angle) };
    let far = Math.hypot(at.x - from.x, at.y - from.y);
    const near = () =>
      placed.some(
        (p) =>
          Math.hypot(way.x * far - p.x, way.y * far - p.y) <
          p.radiusM + radiusM,
      );
    while (near()) far += 5;
    const beside = { x: way.x * far, y: way.y * far };
    placed.push({ ...beside, radiusM: radiusM + CONVOY_GAP_M });
    let note = "";
    try {
      startShipJump(
        ctx,
        pilot,
        {
          ...args,
          shipId: pact.otherShipId,
          targetX: args.targetX + beside.x,
          targetY: args.targetY + beside.y,
        },
        {
          x: lead.arrivalX + beside.x,
          y: lead.arrivalY + beside.y,
          heading: lead.arrivalHeading,
        },
      );
    } catch (error) {
      note =
        error instanceof Error ? error.message : "The jump is not possible";
    }
    ctx.db.skillPact.key.update({ ...pact, used: !note, note });
  }
}
/** The slowest ship sets the pace: how long the others still load, or 0. */
export function convoyWaitsMicros(ctx: Context, shipId: string) {
  if (!ctx.db.skillPact?.count()) return 0n;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let longest = 0n;
  for (const id of convoyOf(ctx.db, shipId)) {
    const drive = id !== shipId && ctx.db.shipJumpDrive.shipId.find(id);
    if (!drive || drive.phase !== "charging") continue;
    const left = drive.phaseStartedAtMicros + drive.phaseDurationMicros - now;
    // A ship that waits itself is ready, and holds up nobody.
    if (drive.energyChargedMJ < drive.energyRequiredMJ && left > longest)
      longest = left;
  }
  return longest;
}

/** Umbrella is always on: a pilot with their defence armed asks the nearest pilot by itself, and
 * not again for a while. */
function offerUmbrellas(ctx: Context) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch,
    { umbrellaReachM, umbrellaAsksMs, umbrellaRestsMs } = ABILITY_RULES;
  for (const { shipId, pilotId, attacker } of [...db.shipDefense.iter()]) {
    if (
      !pilotId ||
      !hasTalent(db, pilotId, UMBRELLA) ||
      flownShip(db, pilotId) !== shipId ||
      shipComputerOffline(ctx, shipId) ||
      pactsOf(db, UMBRELLA, shipId).length ||
      (db.abilityWait.key.find(abilityKey(pilotId, UMBRELLA))?.readyMicros ??
        0n) > now
    )
      continue;
    let nearest: number = umbrellaReachM,
      friend = "";
    for (const seat of db.station.iter()) {
      if (
        !seat.occupantId ||
        seat.shipId === shipId ||
        shipComputerOffline(ctx, seat.shipId)
      )
        continue;
      const far =
        seat.shipId === attacker
          ? Infinity
          : shipsApartM(db, shipId, seat.shipId);
      if (far <= nearest) {
        nearest = far;
        friend = seat.occupantId;
      }
    }
    if (!friend) continue;
    showCue(ctx, pilotId, UMBRELLA, umbrellaAsksMs, friend);
    setWait(ctx, pilotId, UMBRELLA, umbrellaAsksMs + umbrellaRestsMs);
  }
}
/** The guns glow, then fire faster, then are locked, also when the pilot gets up. */
export function stepOvercharge(ctx: Context) {
  const { gunOvercharge } = ctx.db,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!gunOvercharge.count()) return;
  for (const row of [...gunOvercharge.iter()]) {
    if (row.phase !== "locked" && shipComputerOffline(ctx, row.shipId)) {
      if (row.phase === "glow") {
        gunOvercharge.shipId.delete(row.shipId);
      } else {
        const { overLockMs } = ABILITY_RULES;
        gunOvercharge.shipId.update({
          ...row,
          phase: "locked",
          startedMicros: now,
          untilMicros: now + BigInt(overLockMs) * 1000n,
        });
        const pilot = ctx.db.station.shipId.find(row.shipId)?.occupantId;
        if (pilot) showCue(ctx, pilot, "guns-locked", overLockMs);
      }
      continue;
    }
    if (row.untilMicros > now) continue;
    if (row.phase === "locked") {
      gunOvercharge.shipId.delete(row.shipId);
      continue;
    }
    const { overGlowMs, overLockMs } = ABILITY_RULES,
      phase = row.phase === "glow" ? "fast" : "locked",
      lasts =
        phase === "fast"
          ? abilityOf(OVERCHARGE)!.lastsMs - overGlowMs
          : overLockMs;
    gunOvercharge.shipId.update({
      ...row,
      phase,
      startedMicros: now,
      untilMicros: row.untilMicros + BigInt(lasts) * 1000n,
    });
    const pilot = ctx.db.station.shipId.find(row.shipId)?.occupantId;
    if (phase === "locked" && pilot)
      showCue(ctx, pilot, "guns-locked", overLockMs);
  }
}

/** World tick: ships that drifted apart, lost their pilot or have jumped are on their own again. */
export function stepPacts(ctx: Context) {
  if (stepStarts(ctx.timestamp.microsSinceUnixEpoch, 1_000_000n))
    offerUmbrellas(ctx);
  if (!ctx.db.skillPact?.count()) return;
  for (const pact of [...ctx.db.skillPact.iter()]) {
    const { shipId, otherShipId, kind } = pact,
      jumping = [shipId, otherShipId].some((id) => {
        const phase = ctx.db.shipJumpDrive.shipId.find(id)?.phase;
        return !!phase && isJumpDriveActivePhase(phase);
      });
    if (kind === DRONE_FOREMAN) {
      if (!lendHolds(ctx, pact)) ctx.db.skillPact.key.delete(pact.key);
      continue;
    }
    if (kind === CONVOY && jumping) continue;
    if (
      pact.used ||
      flownShip(ctx.db, pact.characterId) !== shipId ||
      flownShip(ctx.db, pact.otherId) !== otherShipId ||
      shipComputerOffline(ctx, shipId) ||
      shipComputerOffline(ctx, otherShipId) ||
      isDead(ctx, pact.characterId) ||
      isDead(ctx, pact.otherId) ||
      !hasTalent(ctx.db, pact.characterId, kind) ||
      shipsApartM(ctx.db, shipId, otherShipId) > PACT_REACH_M[kind]!.holds
    )
      ctx.db.skillPact.key.delete(pact.key);
  }
}

export const pactProjection = t.row("VisibleSkillPactRow", {
  key: t.string().primaryKey(),
  kind: t.string(),
  shipId: t.string(),
  otherShipId: t.string(),
  /** For the two pilots only: who the other one is, and what keeps them apart: why their ship cannot
   * come along, or that the guns of the umbrella are off. */
  name: t.string(),
  note: t.string(),
  /** The viewer gives it (and does not only take it). */
  lead: t.bool(),
});
/** A pair of ships, for everybody who sees both of them. */
export function visiblePactsView(ctx: ReadContext) {
  if (!ctx.db.skillPact?.count()) return [];
  const me = activeCharacterFor(ctx.db, ctx.sender);
  if (!me) return [];
  const seen = new Set(visibleShipIds(ctx));
  seen.add(me.shipId);
  return [...ctx.db.skillPact.iter()].flatMap((pact) => {
    const { key, kind, shipId, otherShipId, characterId, otherId } = pact,
      lead = characterId === me.id,
      mine = lead || otherId === me.id;
    if (!mine && !(seen.has(shipId) && seen.has(otherShipId))) return [];
    return [
      {
        ...{ key, kind, shipId, otherShipId, lead },
        name: mine
          ? (ctx.db.character.id.find(lead ? otherId : characterId)?.name ?? "")
          : "",
        note: !mine
          ? ""
          : kind === UMBRELLA &&
              !ctx.db.shipDefense.shipId.find(shipId)?.pilotId
            ? "off"
            : pact.note,
      },
    ];
  });
}

/** Signs of skills that show on the ship and not on the pilot. */
const ON_SHIPS = ["break-lock", "scoop-cable"] as const;
export const shipCueProjection = t.row("VisibleShipCueRow", {
  key: t.string().primaryKey(),
  shipId: t.string(),
  ability: t.string(),
  /** Break Lock: the ship-local side the kick goes to, 1 or -1. Overcharge: what the guns do now.
   * Scoop: ship-local metres of the door and of the person, "x,y,x,y". */
  target: t.string(),
  startedMicros: t.u64(),
  untilMicros: t.u64(),
});
export function visibleShipCuesView(ctx: ReadContext) {
  const anyGuns = !!ctx.db.gunOvercharge?.count(),
    anyJump = !!ctx.db.shipJumpDrive?.count();
  if (!anyGuns && !anyJump && !ctx.db.abilityCue?.count()) return [];
  const me = activeCharacterFor(ctx.db, ctx.sender);
  if (!me) return [];
  return [...new Set([...visibleShipIds(ctx), me.shipId])].flatMap((shipId) => {
    const pilot = ctx.db.station.shipId.find(shipId)?.occupantId,
      guns = anyGuns && ctx.db.gunOvercharge.shipId.find(shipId),
      jump =
        anyJump &&
        jumpKeepsGuns(ctx.db, shipId) &&
        ctx.db.shipJumpDrive.shipId.find(shipId),
      cues = pilot
        ? ON_SHIPS.flatMap((id) => {
            const cue = ctx.db.abilityCue.key.find(abilityKey(pilot, id));
            // Under the ship's name: its row names the pilot (#1786).
            return cue ? [{ ...cue, key: abilityKey(shipId, id) }] : [];
          })
        : [];
    return [
      ...cues,
      ...(jump
        ? [
            {
              key: abilityKey(shipId, PARTING_SHOT),
              ability: PARTING_SHOT,
              target: "",
              startedMicros: jump.phaseStartedAtMicros,
              untilMicros: jump.phaseStartedAtMicros + jump.phaseDurationMicros,
            },
          ]
        : []),
      ...(guns
        ? [
            {
              ...guns,
              key: abilityKey(shipId, OVERCHARGE),
              ability: OVERCHARGE,
              target: guns.phase,
            },
          ]
        : []),
    ].map(({ key, ability, target, startedMicros, untilMicros }) => ({
      ...{ key, shipId, ability, target, startedMicros, untilMicros },
    }));
  });
}
