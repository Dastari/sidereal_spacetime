import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { SHIELD_SECTORS, shieldSectorOf } from "@sidereal/sim/combat-damage";
import { castEvaHullBeam } from "@sidereal/sim/eva";
import { weaponCycle } from "@sidereal/sim/ship-defense";
import { SHIP_FIGHT } from "@sidereal/sim/ship-fight";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import { wakeShipPower } from "./ship-rest";
import { resolveShipStrike } from "./ship-shields";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const SHIELD_RANGE_MAX_PULSES = 32;
const PAYLOADS = ["he", "emp", "cluster"];

/** One pulse carries one accepted gun shot, or one missile at contact. Keep
 * kinds and amounts equal to fireMount and the missile detonation. */
function pulseOf(spec: string, catalogRevision: string) {
  const [id, payload, extra] = spec.split(":");
  const component = prefabComponentDefinition(id, catalogRevision),
    weapon = component?.weapon;
  if (!component || !weapon || extra !== undefined)
    throw new SenderError(`Unknown ship weapon ${spec}`);
  const missile = weapon.class === "missile";
  if (payload !== undefined && (!missile || !PAYLOADS.includes(payload)))
    throw new SenderError(`Unsupported payload ${spec}`);
  if (missile)
    return {
      kind: payload === "emp" ? "emp" : "explosive",
      damage: weapon.damagePerShot * (payload === "cluster" ? 0.72 : 1),
      strikesPerShot: weapon.projectilesPerShot,
    };
  return {
    kind:
      component.kind === "point-defense"
        ? "pdc"
        : component.kind === "flak-cannon"
          ? "flak"
          : weapon.damageType,
    damage: weaponCycle(component).damagePerShot,
    strikesPerShot: 1,
  };
}

/** Operator-controlled emitter check on a named pilot's current ship. Pulses
 * use the live strike rules against one sector, at point-blank damage. There is
 * no round, attacker or struck component: overflow is reported and discarded,
 * EMP cannot disrupt equipment and automated defense has nobody to answer.
 * `compare` gives every weapon the same starting charge, then puts the bank
 * back. Otherwise pulses accumulate and the generator recovers the loss. */
export function shieldRangePulse(
  ctx: Context,
  args: {
    operationId: string;
    characterId: string;
    shipId: string;
    sector: number;
    weapons: string[];
    compare: boolean;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    { operationId, characterId, shipId, sector, weapons, compare } = args,
    kind = "shield-range-pulse",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  const actor = db.character.id.find(characterId);
  if (
    !actor ||
    actor.shipId !== shipId ||
    !db.ship.id.find(shipId)?.owner.isEqual(actor.owner) ||
    db.gameShipAccess.shipId.find(shipId)?.characterId !== characterId
  )
    throw new SenderError("Current owned ship required");
  if (!Number.isInteger(sector) || sector < 0 || sector >= SHIELD_SECTORS)
    throw new SenderError(`Shield sector must be 0-${SHIELD_SECTORS - 1}`);
  if (!weapons.length || weapons.length > SHIELD_RANGE_MAX_PULSES)
    throw new SenderError(`Choose 1-${SHIELD_RANGE_MAX_PULSES} pulses`);
  const binding = shipPrefabBinding(db, shipId);
  if (!binding) throw new SenderError("Installed prefab required");
  const key = shipId + "|" + sector,
    start = db.shieldSector.key.find(key);
  if (!start?.powered || start.capacityHp <= 0)
    throw new SenderError("Shield sector is offline");
  if (start.chargeHp <= 0)
    throw new SenderError("Shield sector has no charge yet");
  const plans = weapons.map((weapon) => ({
    weapon,
    ...pulseOf(weapon, binding.catalog.revision),
  }));
  // Enter along the sector's own bearing so the ripple meets the real hull.
  const bearing = (sector * Math.PI * 2) / SHIELD_SECTORS,
    outward = [-Math.sin(bearing), Math.cos(bearing)] as const,
    reach = binding.eva.radiusM + 5;
  const contact = castEvaHullBeam(
    binding.eva,
    { x: 0, y: 0, heading: 0 },
    [outward[0] * reach, outward[1] * reach],
    Math.atan2(-outward[0], -outward[1]),
    reach,
  )?.point;
  if (!contact || shieldSectorOf(contact) !== sector)
    throw new SenderError("No hull contact in this sector");
  const pulses = plans.map(({ weapon, kind, damage, strikesPerShot }) => {
    if (compare)
      db.shieldSector.key.update({
        ...db.shieldSector.key.find(key)!,
        chargeHp: start.chargeHp,
      });
    const beforeHp = db.shieldSector.key.find(key)!.chargeHp;
    const strike = resolveShipStrike(
      ctx,
      shipId,
      contact,
      damage,
      kind,
      "",
      outward,
      SHIP_FIGHT.shieldShare,
    );
    const afterHp = db.shieldSector.key.find(key)!.chargeHp;
    return {
      weapon,
      kind,
      damage,
      strikesPerShot,
      beforeHp,
      afterHp,
      drainedHp: beforeHp - afterHp,
      absorbed: strike.absorbed,
      // What a live round would have passed to component armour.
      hullOverflow: strike.physical,
    };
  });
  if (compare) {
    db.shieldSector.key.update(start);
    wakeShipPower(db, shipId);
  }
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      shipId,
      sector,
      compare,
      capacityHp: start.capacityHp,
      pulses,
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
