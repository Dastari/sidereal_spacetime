import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  SHIELD_SECTORS,
  SHIELD_OFFSET_M,
  shieldSectorOf,
  shieldCost,
  shieldResponse,
} from "@sidereal/sim/combat-damage";
import { shieldSide } from "@sidereal/sim/abilities";
import {
  SHIELD_FIELD_M2,
  SHIP_SHIELD,
  shieldEndurance,
  type ShieldLoad,
} from "@sidereal/sim/shield-endurance";
import type world from "./index";
import { focusedSector } from "./ability-state";
import { ownGameShipAccess } from "./game-ship-access-authority";
import { visibleShipIds } from "./shared-world-views";
import { wakeShipPower } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
const keyOf = (shipId: string, sector: number) => shipId + "|" + sector;
const bare = (id: string) => (id.startsWith("mount:") ? id.slice(6) : id);

export function mountDisabled(ctx: Context, shipId: string, mountId: string) {
  const row = ctx.db.shipDisruption?.key.find(shipId + "|" + bare(mountId));
  return !!row && row.untilMicros > ctx.timestamp.microsSinceUnixEpoch;
}

export type ShieldSectorRow = NonNullable<
  ReturnType<
    NonNullable<Context["db"]["shieldSector"]>["by_ship"]["filter"]
  > extends Iterable<infer R>
    ? R
    : never
>;
export function shieldSectorsOf(
  ctx: Context,
  shipId: string,
): ShieldSectorRow[] {
  return [...(ctx.db.shieldSector?.by_ship.filter(shipId) ?? [])];
}
export function isShieldCharging(
  sectors: readonly ShieldSectorRow[],
  now: bigint,
) {
  if (!sectors.length) return true;
  for (const s of sectors) {
    if (
      s.capacityHp === 0 ||
      (s.chargeHp < s.capacityHp && s.rechargeAtMicros <= now)
    )
      return true;
  }
  return false;
}
/** Read before solving the grid. A cold start asks the solver to qualify
 * active demand, and undamaged banks only need their idle draw. */
export function shieldCharging(ctx: Context, shipId: string) {
  return isShieldCharging(
    shieldSectorsOf(ctx, shipId),
    ctx.timestamp.microsSinceUnixEpoch,
  );
}

function expireShieldEvents(
  ctx: Context,
  shipId: string,
  now: bigint,
  flags?: { hasDisruption?: boolean; hasShieldImpact?: boolean },
) {
  let activeEvents = false;
  if (flags?.hasDisruption !== false) {
    for (const row of ctx.db.shipDisruption?.by_ship.filter(shipId) ?? []) {
      if (row.untilMicros <= now) ctx.db.shipDisruption.key.delete(row.key);
      else activeEvents = true;
    }
  }
  if (flags?.hasShieldImpact !== false) {
    for (const row of ctx.db.shieldImpact?.by_ship.filter(shipId) ?? []) {
      if (row.activatedMicros + 2_000_000n < now)
        ctx.db.shieldImpact.key.delete(row.key);
      else activeEvents = true;
    }
  }
  return activeEvents;
}

/** Invalidate on loss of grid authority, retaining charge without allowing
 * any outage interval to contribute to regeneration. */
export function suspendShipShields(ctx: Context, shipId: string) {
  wakeShipPower(ctx.db, shipId);
  expireShieldEvents(ctx, shipId, ctx.timestamp.microsSinceUnixEpoch);
  for (const bank of ctx.db.shieldSector?.by_ship.filter(shipId) ?? []) {
    if (bank.powered)
      ctx.db.shieldSector.key.update({
        ...bank,
        powered: false,
        rechargePerS: 0,
        updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
  }
}

/** Called after the authoritative grid solve. Never recover charge for
 * power outages, unsolved intervals or time spent in the recharge delay.
 * A new or switched-off field starts empty and builds at the generator rate.
 * Only an unsolved interval (see suspendShipShields) keeps its charge, so a
 * recompile in the middle of a fight cannot drop the field.
 * Unchanged sectors issue no writes while idle. */
export function tickShipShields(
  ctx: Context,
  shipId: string,
  capacityHp: number,
  rechargePerS: number,
  rechargeDelayS: number,
  powered: boolean,
  flags?: {
    hasDisruption?: boolean;
    hasShieldImpact?: boolean;
    preReadSectors?: readonly ShieldSectorRow[];
  },
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const activeEvents = expireShieldEvents(ctx, shipId, now, flags);
  const table = ctx.db.shieldSector;
  if (!table) return !activeEvents;
  const previous = flags?.preReadSectors ?? [...table.by_ship.filter(shipId)];
  if (!previous.length && !(capacityHp > 0)) return !activeEvents;
  const capacity = Math.max(0, capacityHp) / SHIELD_SECTORS;
  const ready = previous.filter(
    (s) => s.chargeHp < capacity && s.rechargeAtMicros <= now,
  );
  // Shift Shields, mastered: the chosen side takes everything until it is full (#471).
  const focus = ready.length ? focusedSector(ctx.db, shipId, now) : undefined;
  const side = focus === undefined ? undefined : shieldSide(focus);
  const first = side && ready.filter((s) => side.includes(s.sector));
  const served = new Set((first?.length ? first : ready).map((s) => s.sector));
  const charging = served.size;
  const available = charging ? Math.max(0, rechargePerS) / charging : 0;
  const delayMicros = BigInt(Math.round(Math.max(0, rechargeDelayS) * 1e6));
  powered = powered && capacity > 0;
  let steady = !activeEvents;
  for (let sector = 0; sector < SHIELD_SECTORS; sector++) {
    const old = previous.find((s) => s.sector === sector);
    const rate = powered && old && served.has(sector) ? available : 0;
    const start =
      old && old.updatedMicros > old.rechargeAtMicros
        ? old.updatedMicros
        : (old?.rechargeAtMicros ?? now);
    const dt =
      powered && old?.powered
        ? Math.min(0.05, Math.max(0, Number(now - start) / 1e6))
        : 0;
    const chargeHp = Math.min(
      capacity,
      powered ? (old?.chargeHp ?? 0) + dt * rate : 0,
    );
    if (powered && chargeHp < capacity) steady = false;
    if (
      old &&
      old.powered === powered &&
      old.chargeHp === chargeHp &&
      old.rechargePerS === rate &&
      old.capacityHp === capacity &&
      old.delayMicros === delayMicros
    )
      continue;
    steady = false;
    const row = {
      key: keyOf(shipId, sector),
      shipId,
      sector,
      chargeHp,
      capacityHp: capacity,
      rechargePerS: rate,
      powered,
      delayMicros,
      rechargeAtMicros: old?.rechargeAtMicros ?? 0n,
      updatedMicros: now,
    };
    if (old) table.key.update(row);
    else table.insert(row);
  }
  return steady;
}

/** Takes this much from the whole field, the same on every side, and says how much is left. While it
 * goes on, nothing recharges. */
export function drainShipShields(ctx: Context, shipId: string, hp: number) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  let left = 0;
  for (const bank of shieldSectorsOf(ctx, shipId)) {
    if (!bank.powered) continue;
    // Also with nothing left: a ship at rest would not begin to recharge afterwards.
    wakeShipPower(ctx.db, shipId);
    const chargeHp = Math.max(0, bank.chargeHp - hp / SHIELD_SECTORS);
    left += chargeHp;
    ctx.db.shieldSector.key.update({
      ...bank,
      ...{ chargeHp, rechargePerS: 0, updatedMicros: now },
      rechargeAtMicros: now + bank.delayMicros,
    });
  }
  return left;
}

/**
 * A load on every square metre of the hull for `dtS` seconds: a storm, radiation. It only takes charge.
 * The generators go on against it, so a shield with more power than the load stands for ever. A side
 * that took a real hit waits as always, the others go on. `through` is the damage on a square metre that no shield took.
 */
export function loadShipShields(
  ctx: Context,
  shipId: string,
  { kind, perM2S }: ShieldLoad,
  dtS: number,
): { through: number; holds: boolean; failsInS: number } {
  const cost = shieldCost(kind.toLowerCase()),
    damage = Math.max(0, perM2S * dtS),
    wanted = damage * cost * SHIP_SHIELD.sideM2;
  let taken = 0,
    charge = 0,
    recharge = 0,
    full = true;
  for (const bank of shieldSectorsOf(ctx, shipId)) {
    if (!bank.powered) continue;
    const drained = Math.min(wanted, bank.chargeHp);
    taken += drained;
    charge += bank.chargeHp - drained;
    recharge += bank.rechargePerS;
    full &&= bank.chargeHp >= bank.capacityHp;
    if (!drained) continue;
    wakeShipPower(ctx.db, shipId);
    ctx.db.shieldSector.key.update({
      ...bank,
      chargeHp: bank.chargeHp - drained,
    });
  }
  const { holds, failsInS } = shieldEndurance(
    {
      chargePerM2: charge / SHIELD_FIELD_M2,
      rechargePerM2S: recharge / SHIELD_FIELD_M2,
    },
    { kind: kind.toLowerCase(), perM2S },
  );
  // It was full again, so the generators give more than this takes. They rest then: no rate to read.
  const restored = full && charge > 0;
  return {
    through: Math.max(0, damage - taken / SHIELD_FIELD_M2 / cost),
    holds: holds || restored,
    failsInS: restored ? Infinity : failsInS,
  };
}

/** Called only after the server has admitted a hit. The contact is anchored
 * to the actual hull ray intersection, never a bounding sphere. */
export function resolveShipStrike(
  ctx: Context,
  shipId: string,
  local: readonly [number, number],
  damage: number,
  kind: string,
  objectId: string,
  outward: readonly [number, number] = local,
  /** What the field loses for a hit, as a share. It holds back as much of it as ever. */
  share = 1,
) {
  kind = kind.toLowerCase();
  const sector = shieldSectorOf(local),
    key = keyOf(shipId, sector);
  if (damage > 0) ctx.db.shipTow?.shipId.delete(shipId);
  const bank = ctx.db.shieldSector?.key.find(key);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const response = shieldResponse(
    damage,
    kind,
    bank?.powered ? bank.chargeHp : 0,
    share,
  );
  const { physical, absorbed, disruptionMicros } = response;
  const offsetM = absorbed > 0 ? SHIELD_OFFSET_M : 0;
  if (bank && bank.powered && damage > 0) {
    wakeShipPower(ctx.db, shipId);
    const chargeHp = Math.max(0, bank.chargeHp - response.drained);
    ctx.db.shieldSector.key.update({
      ...bank,
      chargeHp,
      rechargePerS: 0,
      updatedMicros: now,
      rechargeAtMicros: now + bank.delayMicros,
    });
    if (absorbed > 0) {
      const table = ctx.db.shieldImpact,
        old = table.key.find(key);
      const length = Math.hypot(...outward);
      const row = {
        key,
        shipId,
        sector,
        activatedMicros: now,
        sequence: old && old.sequence >= now ? old.sequence + 1n : now,
        localX: local[0] + (length ? outward[0] / length : 0) * offsetM,
        localY: local[1] + (length ? outward[1] / length : 1) * offsetM,
        strength: chargeHp / bank.capacityHp,
        kind,
        absorbed,
        offsetM,
      };
      if (old) table.key.update(row);
      else table.insert(row);
    }
  }
  const disabled = disruptionMicros > 0n && !!objectId;
  if (disabled) {
    wakeShipPower(ctx.db, shipId);
    const mountId = bare(objectId),
      key = shipId + "|" + mountId;
    const table = ctx.db.shipDisruption,
      old = table.key.find(key),
      untilMicros = now + disruptionMicros;
    if (!old) table.insert({ key, shipId, mountId, untilMicros });
    else if (old.untilMicros < untilMicros)
      table.key.update({ ...old, untilMicros });
  }
  return { physical, absorbed, disabled, offsetM };
}

/** The ripple that everybody sees on some sectors: like a hit the shield took, without one. */
export function flashShields(
  ctx: Context,
  shipId: string,
  lit: readonly { sector: number; strength: number; absorbed: number }[],
) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const { sector, strength, absorbed } of lit) {
    const key = keyOf(shipId, sector),
      old = ctx.db.shieldImpact.key.find(key),
      angle = (sector * Math.PI * 2) / SHIELD_SECTORS;
    const row = {
      ...{ key, shipId, sector, strength, absorbed },
      activatedMicros: now,
      sequence: old && old.sequence >= now ? old.sequence + 1n : now,
      localX: -Math.sin(angle),
      localY: Math.cos(angle),
      kind: "energy",
      offsetM: SHIELD_OFFSET_M,
    };
    if (old) ctx.db.shieldImpact.key.update(row);
    else ctx.db.shieldImpact.insert(row);
  }
}

export function ownShipShields(ctx: ReadContext) {
  const [access] = ownGameShipAccess(ctx);
  if (!access || !ctx.db.character.id.find(access.characterId)?.connected)
    return [];
  return [...ctx.db.shieldSector.by_ship.filter(access.shipId)]
    .filter((s) => s.capacityHp > 0)
    .map(
      ({
        key,
        shipId,
        sector,
        chargeHp,
        capacityHp,
        rechargePerS,
        powered,
        rechargeAtMicros,
        updatedMicros,
      }) => ({
        key,
        shipId,
        sector,
        chargeHp,
        capacityHp,
        rechargePerS,
        powered,
        rechargeAtMicros,
        updatedMicros,
      }),
    );
}

export function visibleShieldImpacts(ctx: ReadContext) {
  const ids = new Set(visibleShipIds(ctx));
  const [access] = ownGameShipAccess(ctx);
  if (access && ctx.db.character.id.find(access.characterId)?.connected)
    ids.add(access.shipId);
  return [...ids].flatMap((id) =>
    [...ctx.db.shieldImpact.by_ship.filter(id)].map(
      ({
        key,
        shipId,
        sector,
        sequence,
        activatedMicros,
        localX,
        localY,
        strength,
        absorbed,
        kind,
        offsetM,
      }) => ({
        key,
        shipId,
        sector,
        sequence,
        activatedMicros,
        localX,
        localY,
        strength,
        absorbed,
        kind,
        offsetM,
      }),
    ),
  );
}
