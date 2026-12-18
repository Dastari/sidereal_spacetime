import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { impactedMount } from "@sidereal/sim/ship-defense";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import type { P2 } from "@sidereal/sim/eva";
import { resolveShipStrike } from "./ship-shields";
import { damageComponent, isShipDestroyed } from "./combat-damage";
import { shipPrefabBinding } from "./ship-logic";
import { isShipLockedInTransit } from "./transit-gate";
import { shipsActivelyDocked } from "./eva-docking";

type Context = ReducerCtx<InferSchema<typeof world>>;
const NEVER = 0xffffffffffffffffn;
export function readState(ctx: Context, shipId: string) {
  return (
    ctx.db.shipDefense.shipId.find(shipId) ?? {
      shipId,
      pilotId: "",
      connection: "",
      dueMicros: NEVER,
      attacker: "",
      untilMicros: 0n,
      updatedMicros: 0n,
      heading: 0,
      status: "Manual",
      lastDamage: 0,
      shotsLeft: -1,
    }
  );
}
export type State = ReturnType<typeof readState>;
export function save(ctx: Context, row: State) {
  const table = ctx.db.shipDefense;
  if (table.shipId.find(row.shipId)) table.shipId.update(row);
  else table.insert(row);
}

export function applyShipStrike(
  ctx: Context,
  shipId: string,
  victimId: string,
  local: P2,
  amount: number,
  kind: string,
  causationId: string,
  outward?: P2,
) {
  const other = shipPrefabBinding(ctx.db, victimId);
  if (
    !other ||
    victimId === shipId ||
    shipsActivelyDocked(ctx.db, shipId, victimId) ||
    isShipLockedInTransit(ctx.db, victimId)
  )
    return "Blocked";
  const destroyed = new Set(
    [...ctx.db.shipComponentDamage.by_ship.filter(victimId)]
      .filter((d) => d.hp <= 0)
      .map((d) => d.objectId),
  );
  const objectId = impactedMount(
    other.doc,
    prefabShipObjects(other.doc, other.catalog),
    local,
    destroyed,
  );
  if (!objectId || isShipDestroyed(ctx, victimId)) return "Disabled contact";
  const result = resolveShipStrike(
    ctx,
    victimId,
    local,
    amount,
    kind,
    objectId,
    outward,
  );
  const damage =
    result.physical > 0
      ? damageComponent(ctx, victimId, objectId, result.physical, false, {
          causationId,
        }).damage
      : 0;
  if (damage > 0 || result.absorbed > 0 || result.disabled) {
    const victim = readState(ctx, victimId);
    victim.attacker = shipId;
    victim.untilMicros = ctx.timestamp.microsSinceUnixEpoch + 30000000n;
    save(ctx, victim);
  }
  return { damage, offsetM: result.offsetM };
}
