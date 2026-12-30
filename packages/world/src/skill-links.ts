/**
 * The links between two branches of the skill tree (#1465) that have a button: Shared Air, Scoop
 * and Vent the Arc. The other three work where a medkit, a jump or a repair bay is used.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  ABILITY_RULES,
  type AbilityDefinition,
} from "@sidereal/content/progression";
import { shieldSide } from "@sidereal/sim/abilities";
import { SHIELD_SECTORS, shieldSectorOf } from "@sidereal/sim/combat-damage";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import { evaluateShipTetherRange } from "@sidereal/sim/eva-tether";
import { AIR_HOSE, SCOOP, hasTalent, setWait, showCue } from "./ability-state";
import { isDead } from "./combat-damage";
import { apartM } from "./cover";
import {
  defaultSuitRow,
  normalizeSuit,
  resolveBoardingAuthority,
  writeSuit,
} from "./eva";
import { takeAboard } from "./eva-tether";
import { clearThrow, peopleNear } from "./people-near";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { prefabPowerReady } from "./ship-power";
import { wakeShipPower } from "./ship-rest";
import { flashShields, shieldSectorsOf } from "./ship-shields";
import { flownShip } from "./skill-pacts";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;
type Body = NonNullable<
  ReturnType<Context["db"]["evaBody"]["characterId"]["find"]>
>;
type Cue = NonNullable<ReturnType<Context["db"]["abilityCue"]["key"]["find"]>>;

function fail(message: string): never {
  throw new SenderError(message);
}

/** Vent the Arc: the side of the shield the pilot aims at pays for guns that are cold again. */
export function ventArc(
  ctx: Context,
  actor: Actor,
  { id, waitMs }: AbilityDefinition,
  aim: number,
) {
  const { shipId } = actor,
    now = ctx.timestamp.microsSinceUnixEpoch,
    rows = shieldSectorsOf(ctx, shipId);
  if (rows.length !== SHIELD_SECTORS || rows.some((r) => !r.powered))
    fail("Your shields are down");
  const side = shieldSide(shieldSectorOf([-Math.sin(aim), Math.cos(aim)])).map(
    (sector) => rows.find((r) => r.sector === sector)!,
  );
  const sum = (key: "chargeHp" | "capacityHp") =>
    side.reduce((n, r) => n + r[key], 0);
  if (sum("chargeHp") < sum("capacityHp") * ABILITY_RULES.ventNeeds)
    fail("That side of your shield has less than half its charge");
  const hot = [...ctx.db.shipWeaponCycle.by_ship.filter(shipId)].filter(
    (cycle) => cycle.heatJ > 0,
  );
  if (!hot.length) fail("Your guns are cool");
  for (const cycle of hot)
    ctx.db.shipWeaponCycle.key.update({ ...cycle, heatJ: 0 });
  for (const row of side)
    ctx.db.shieldSector.key.update({
      ...row,
      chargeHp: 0,
      rechargePerS: 0,
      updatedMicros: now,
      rechargeAtMicros: now + row.delayMicros,
    });
  flashShields(
    ctx,
    shipId,
    side.map(({ sector, chargeHp }) => ({
      sector,
      strength: 1,
      absorbed: chargeHp,
    })),
  );
  setWait(ctx, actor.id, id, waitMs);
  wakeShipPower(ctx.db, shipId);
}

/** Shared Air: ask the nearest person to join suits. */
export function offerAir(
  ctx: Context,
  actor: Actor,
  { id, lastsMs, waitMs }: AbilityDefinition,
) {
  const { hoseReachM } = ABILITY_RULES,
    near = peopleNear(ctx, actor, hoseReachM).find((body) =>
      clearThrow(ctx, actor, body, hoseReachM),
    );
  if (!near) fail(`Nobody is within ${hoseReachM} m`);
  showCue(ctx, actor.id, id, lastsMs, near.id);
  setWait(ctx, actor.id, id, waitMs);
}
export function joinSuits(ctx: Context, giver: Actor, taker: Actor) {
  if ((apartM(ctx, giver, taker) ?? Infinity) > ABILITY_RULES.hoseReachM)
    fail(`Stay within ${ABILITY_RULES.hoseReachM} m`);
  showCue(ctx, giver.id, AIR_HOSE, ABILITY_RULES.hoseMs, taker.id);
}
const suitOf = (ctx: Context, { id, owner }: Actor) => {
  const row = ctx.db.evaSuit.characterId.find(id);
  return row ? normalizeSuit(row) : defaultSuitRow(ctx, id, owner, 0);
};
/** A hose moves what is in the two suits, a little at every step, and never makes any. */
function stepHose(ctx: Context, hose: Cue, now: bigint) {
  const giver = ctx.db.character.id.find(hose.characterId),
    taker = ctx.db.character.id.find(hose.target);
  if (
    !giver?.connected ||
    !taker?.connected ||
    isDead(ctx, giver.id) ||
    isDead(ctx, taker.id) ||
    (apartM(ctx, giver, taker) ?? Infinity) > ABILITY_RULES.hoseReachM
  ) {
    ctx.db.abilityCue.key.delete(hose.key);
    return;
  }
  const steps = Math.max(1, Math.ceil(Number(hose.untilMicros - now) / 250e3)),
    a = suitOf(ctx, giver),
    b = suitOf(ctx, taker),
    oxygen = (b.oxygenLitres - a.oxygenLitres) / 2 / steps,
    power = (b.powerJ - a.powerJ) / 2 / steps;
  if (!oxygen && !power) return;
  for (const [suit, way] of [
    [a, 1],
    [b, -1],
  ] as const)
    writeSuit(ctx, {
      ...suit,
      oxygenLitres: suit.oxygenLitres + way * oxygen,
      powerJ: suit.powerJ + way * power,
      revision: suit.revision + 1n,
    });
}

/** How a ship passes somebody in space: metres from its hull, metres a second, and the door they
 * would come in by. */
function passOf(ctx: Context, shipId: string, body: Body) {
  const motion = shipMotionOf<ShipMotionRow>(ctx.db, shipId),
    eva = shipPrefabBinding(ctx.db, shipId)?.eva;
  if (!motion || !eva || motion.systemId !== body.systemId) return undefined;
  const door = eva.entries
    .map((entry) => {
      const [x, y] = shipToWorld(motion, entry.outside);
      return { entry, far: Math.hypot(body.x - x, body.y - y) };
    })
    .sort((a, b) => a.far - b.far)[0]?.entry;
  return (
    door && {
      motion,
      door,
      farM: evaluateShipTetherRange(motion, [body.x, body.y], eva, Infinity)
        .distanceM,
      mps: Math.hypot(body.vx - motion.vx, body.vy - motion.vy),
    }
  );
}
/** Scoop: ask the nearest person in space. They come aboard when the ship passes them. */
export function offerScoop(
  ctx: Context,
  actor: Actor,
  { id, lastsMs, waitMs }: AbilityDefinition,
) {
  const { scoopAsksM } = ABILITY_RULES;
  const near = [...ctx.db.evaBody.iter()]
    .flatMap((body) => {
      const person = ctx.db.character.id.find(body.characterId),
        farM = passOf(ctx, actor.shipId, body)?.farM ?? Infinity;
      return person?.connected && farM <= scoopAsksM && !isDead(ctx, person.id)
        ? [{ person, body, farM }]
        : [];
    })
    .sort((a, b) => a.farM - b.farM || (a.person.id < b.person.id ? -1 : 1))[0];
  if (!near) fail(`Nobody is in space within ${scoopAsksM} m`);
  const boarding = resolveBoardingAuthority(
    ctx,
    near.person,
    actor.shipId,
    near.body.exitShipId || near.person.shipId,
  );
  if (!boarding.ok) fail(`${near.person.name} may not come aboard your ship`);
  showCue(ctx, actor.id, id, lastsMs, near.person.id);
  setWait(ctx, actor.id, id, waitMs);
}
function shipComputerOffline(ctx: Context, shipId: string) {
  return (
    !prefabPowerReady({ db: ctx.db }, shipId) &&
    (!ctx.db.shipSystemsDirty?.shipId.find(shipId) ||
      !ctx.db.shipPowerState?.shipId.find(shipId)?.corePowered)
  );
}

/** They said yes: the cable waits for the ship to come near. */
export function takeScoop(ctx: Context, giver: Actor, taker: Actor) {
  const shipId = flownShip(ctx.db, giver.id);
  if (!shipId || shipComputerOffline(ctx, shipId))
    fail("Nobody flies that ship now");
  if (!ctx.db.evaBody.characterId.find(taker.id)) fail("You are not in space");
  showCue(ctx, giver.id, SCOOP_READY, ABILITY_RULES.scoopHoldsMs, taker.id);
}
/** The pilot waits to come near enough, and the cable that takes somebody in. */
const SCOOP_READY = "scoop-ready",
  SCOOP_CABLE = "scoop-cable";
function stepScoop(ctx: Context, cue: Cue) {
  const shipId = flownShip(ctx.db, cue.characterId),
    person = ctx.db.character.id.find(cue.target),
    body = ctx.db.evaBody.characterId.find(cue.target);
  if (
    !shipId ||
    shipComputerOffline(ctx, shipId) ||
    !person?.connected ||
    !body ||
    isDead(ctx, person.id) ||
    !hasTalent(ctx.db, cue.characterId, SCOOP)
  ) {
    ctx.db.abilityCue.key.delete(cue.key);
    return;
  }
  const pass = passOf(ctx, shipId, body),
    { scoopReachM, scoopMps, scoopCableMs } = ABILITY_RULES;
  if (!pass || pass.farM > scoopReachM || pass.mps > scoopMps) return;
  const boarding = resolveBoardingAuthority(
    ctx,
    person,
    shipId,
    body.exitShipId || person.shipId,
  );
  if (
    !boarding.ok ||
    !takeAboard(ctx, person, body, shipId, boarding, pass.door.inside)
  )
    return;
  ctx.db.abilityCue.key.delete(cue.key);
  const from = worldToShip(pass.motion, [body.x, body.y]);
  showCue(
    ctx,
    cue.characterId,
    SCOOP_CABLE,
    scoopCableMs,
    [...pass.door.outside, ...from].map((m) => m.toFixed(1)).join(","),
  );
}

/** World tick, four times a second. */
export function stepLinks(ctx: Context) {
  const { abilityCue } = ctx.db,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!abilityCue.count()) return;
  for (const cue of [...abilityCue.iter()])
    if (cue.untilMicros <= now) continue;
    else if (cue.ability === AIR_HOSE) stepHose(ctx, cue, now);
    else if (cue.ability === SCOOP_READY) stepScoop(ctx, cue);
}
