/**
 * Running dark on the server: who may switch it on, what ends it and who is told (wiki
 * `Architecture/Visibility and Interest Management`, "Running dark"). Numbers and formulas are in
 * `packages/sim/src/running-dark.ts`.
 */
import { SENSOR_PING } from "@sidereal/content/economy-private";
import { POWER_HELP, SHIP_WITHOUT_POWER } from "@sidereal/sim/power-help";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  darkHeat,
  darkRefusal,
  darkSignature,
  weaponsCold,
} from "@sidereal/sim/running-dark";
import type { Signature } from "@sidereal/sim/sensor-signature";
import type world from "./index";
import { hasTalent } from "./ability-state";
import { isShipDestroyed } from "./combat-damage";
import { pilotHoldsHelm } from "./pilot-intent-guard";
import { signalsChanged } from "./scanner-signals";
import { shipMotionOf } from "./ship-motion";
import { ownWorldAdmission, visibleShipIds } from "./shared-world-views";
import { isShipLockedInTransit } from "./transit-gate";
import { currentShipPower, prefabPowerReady } from "./ship-power";
import { pilot } from "./ship-mount-activation";
import { wakeShipFlight, wakeShipPower } from "./ship-rest";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** The table may be missing in the small databases of older tests. */
type DarkDb = Partial<
  Pick<ReadContext["db"], "shipRunningDark" | "shipSensorPing">
>;
type Docked = (ctx: Context, shipId: string) => boolean;

const rowOf = (db: DarkDb, shipId: string) =>
  db.shipRunningDark?.shipId.find(shipId) ?? undefined;
export const isRunningDark = (db: DarkDb, shipId: string) =>
  !!rowOf(db, shipId)?.dark;

/** Weapons without power: while dark, and for a moment afterwards. */
export const weaponsAreCold = (db: DarkDb, shipId: string, now: bigint) =>
  weaponsCold(rowOf(db, shipId), now);

export const signatureInTheDark = (
  db: DarkDb,
  shipId: string,
  signature: Signature,
  now: bigint,
) => {
  const signal = darkSignature(signature, rowOf(db, shipId), now);
  if (db.shipSensorPing?.shipId.find(shipId)?.active)
    return { ...signal, em: signal.em + SENSOR_PING.signal };
  return signal;
};

/** Open maps learn it at once, not within a second. */
function darkChanged({ db }: Context, shipId: string) {
  const at = shipMotionOf(db, shipId);
  if (at) signalsChanged(db, at.systemId);
}
/** Back to normal. False when the ship was not dark. */
export function leaveDark(ctx: Context, shipId: string, reason: string) {
  const row = rowOf(ctx.db, shipId);
  if (!row?.dark) return false;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  ctx.db.shipRunningDark.shipId.update({
    ...row,
    dark: false,
    sinceMicros: now,
    heat: darkHeat(row, now),
    ended: reason,
  });
  darkChanged(ctx, shipId);
  wakeShipPower(ctx.db, shipId);
  wakeShipFlight(ctx.db, shipId);
  return true;
}

/** What makes running dark impossible right now, or "". The step asks again every time. */
function obstacle(ctx: Context, shipId: string, docked: Docked) {
  const { db } = ctx;
  const occupant = db.station.shipId.find(shipId)?.occupantId;
  if (isShipDestroyed(ctx, shipId)) return "destroyed";
  if (db.shipSensorPing?.shipId.find(shipId)?.active) return "ping";
  if (
    db.shipTransit?.shipId.find(shipId)?.reason === "" ||
    isShipLockedInTransit(db, shipId) ||
    (!!occupant && db.input.characterId.find(occupant)?.sprint)
  )
    return "jump";
  if (docked(ctx, shipId)) return "docked";
  if (db.shipAfterburner?.shipId.find(shipId)?.requested) return "burner";
  // Only a solve without power ends it. A missing one lasts a tick or two after a refit or damage,
  // and a late server step ("stale-power") is refreshed later in the same world tick.
  if (
    !prefabPowerReady({ db }, shipId) &&
    (!db.shipSystemsDirty?.shipId.find(shipId) ||
      !db.shipPowerState?.shipId.find(shipId)?.corePowered)
  )
    return "power";
  return "";
}
const REFUSALS: Readonly<Record<string, string>> = {
  destroyed: "The ship is disabled",
  ping: "The scanner is still emitting",
  jump: "Leave cruise first",
  docked: "Undock first",
  burner: "Release the burner first",
  power: `${SHIP_WITHOUT_POWER}. ${POWER_HELP}`,
};

export function setRunningDark(
  ctx: Context,
  { shipId, enabled }: { shipId: string; enabled: boolean },
  docked: Docked,
) {
  const actor = pilot(ctx, shipId);
  if (!enabled) {
    leaveDark(ctx, shipId, "switch");
    return;
  }
  const row = rowOf(ctx.db, shipId);
  if (row?.dark) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const refusal =
    REFUSALS[obstacle(ctx, shipId, docked)] ?? darkRefusal(row, now);
  if (refusal) throw new SenderError(refusal);
  if (!currentShipPower(ctx, shipId)?.corePowered)
    throw new SenderError(REFUSALS.power!);
  const next = {
    shipId,
    characterId: actor.id,
    dark: true,
    sinceMicros: now,
    heat: darkHeat(row, now),
    ended: "",
    skill: hasTalent(ctx.db, actor.id, "run-cold+")
      ? 2
      : hasTalent(ctx.db, actor.id, "run-cold")
        ? 1
        : 0,
  };
  if (row) ctx.db.shipRunningDark.shipId.update(next);
  else ctx.db.shipRunningDark.insert(next);
  darkChanged(ctx, shipId);
  wakeShipPower(ctx.db, shipId);
  wakeShipFlight(ctx.db, shipId);
}

/** Every world step, before power and flight: ends it as soon as something no longer holds. */
export function stepRunningDark(ctx: Context, docked: Docked) {
  const table = ctx.db.shipRunningDark;
  if (!table) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...table.by_dark.filter(true)]) {
    const { shipId, characterId } = row;
    const helm = pilotHoldsHelm(ctx, characterId, shipId);
    const reason =
      obstacle(ctx, shipId, docked) ||
      (!helm ? "helm" : darkHeat(row, now) >= 1 ? "heat" : "");
    if (reason) leaveDark(ctx, shipId, reason);
  }
}

/** For the people aboard. */
export function ownShipRunningDark(ctx: ReadContext) {
  const [admitted] = ownWorldAdmission(ctx);
  const row = admitted && rowOf(ctx.db, admitted.shipId);
  if (!row) return [];
  const { shipId, dark, sinceMicros, heat, ended, skill } = row;
  return [{ shipId, dark, sinceMicros, heat, ended, skill }];
}

/** For everybody who sees the ship from near by: its look. */
export function visibleShipsRunningDark(ctx: ReadContext) {
  return visibleShipIds(ctx).flatMap((shipId) =>
    isRunningDark(ctx.db, shipId) ? [{ shipId }] : [],
  );
}
