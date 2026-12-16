import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  prefabMountObjectId,
  shipComponentCatalogFor,
} from "@sidereal/sim/prefab-ship-systems";
import { mountReceiptKey, mountSlotKey } from "@sidereal/sim/ship-mounts";
import type world from "./index";
import { prefabBindingOf } from "./combat-damage";
import { canRecordConstructionPilot } from "./construction-pilot-authority";
import { visibleShipMotion } from "./shared-world-views";
import { currentShipPower } from "./ship-power";
import { shipSystemsAvailabilityOf } from "./ship-systems";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

// A visual event throttle only. Catalogue balance, targeting and damage are
// deliberately outside this command. No transforms are supplied by the client.
export const MOUNT_ACTIVATION_INTERVAL_MICROS = 400_000n;
const RECENT_REQUESTS = 16;

export function activateShipMount(
  ctx: Context,
  {
    shipId,
    mountId,
    operationId,
  }: { shipId: string; mountId: string; operationId: string },
) {
  const { db } = ctx;
  const actors = [...db.character.by_owner.filter(ctx.sender)];
  const actor = actors[0];
  if (actors.length !== 1 || !actor?.connected || actor.shipId !== shipId)
    throw new SenderError("Active pilot required");
  const seat = db.station.shipId.find(shipId);
  // Recording a helm command may need to compile one pending flight change
  // after seating moved the character. Recheck the same grant, live power,
  // computer and connection lease as piloting input.
  if (
    !seat?.operational ||
    seat.occupantId !== actor.id ||
    db.evaBody.characterId.find(actor.id) ||
    db.stationVisitorAdmission.characterId.find(actor.id) ||
    !db.constructionFlightBinding.shipId.find(shipId)
  )
    throw new SenderError("Active pilot required");
  if (!canRecordConstructionPilot(ctx, actor.id))
    throw new SenderError("Current pilot control required");

  let key: string, request: string;
  try {
    key = mountSlotKey(shipId, mountId);
    request = mountReceiptKey(actor.id, operationId);
  } catch {
    throw new SenderError("Invalid mount or operation ID");
  }
  const events = db.shipMountActivation;
  const prior = events.key.find(key);
  if (prior?.recentRequests.includes(request)) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (prior && now - prior.activatedMicros < MOUNT_ACTIVATION_INTERVAL_MICROS)
    throw new SenderError("Mount cooling down");

  const instance = db.constructionInstance.id.find(shipId);
  const binding = instance && prefabBindingOf(instance);
  const mount = binding?.doc.mounts.find(
    (m) => m.id === mountId && m.attach === "top",
  );
  if (!binding || !mount) throw new SenderError("Unknown roof mount");
  // A persisted socket supersedes its prefab component, even when emptied.
  const slot = db.shipMountSlot.key.find(key);
  const componentId = slot
    ? slot.socketedItemId && slot.componentDefinitionId
    : mount.component;
  const component = shipComponentCatalogFor(binding.catalog).components.find(
    (c) => c.id === componentId,
  );
  if (component?.family !== "weapon")
    throw new SenderError("Incompatible mount");

  const id = prefabMountObjectId(mountId);
  const power = currentShipPower(ctx, shipId);
  const status = shipSystemsAvailabilityOf(ctx, shipId, "combat")?.[id];
  if (
    !power?.corePowered ||
    !(JSON.parse(power.supplyJson)[id] >= 1) ||
    !status ||
    !(status.power >= 1 && status.performance > 0 && status.fuel > 0)
  )
    throw new SenderError("Mount unavailable");

  const row = {
    key,
    shipId,
    mountId,
    sequence: (prior?.sequence ?? 0n) + 1n,
    activatedMicros: now,
    recentRequests: [
      ...(prior?.recentRequests ?? []).slice(1 - RECENT_REQUESTS),
      request,
    ],
  };
  if (prior) events.key.update(row);
  else events.insert(row);
}

/** The shared-world discovery scope, plus the caller's own occupied lab helm. */
export function visibleShipMountActivations(ctx: ReadContext) {
  const ids = new Set(visibleShipMotion(ctx).map((m) => m.shipId));
  for (const actor of ctx.db.character.by_owner.filter(ctx.sender)) {
    if (
      actor.connected &&
      ctx.db.station.shipId.find(actor.shipId)?.occupantId === actor.id
    )
      ids.add(actor.shipId);
  }
  return [...ids].flatMap((id) =>
    [...ctx.db.shipMountActivation.by_ship.filter(id)].map(
      ({ key, shipId, mountId, sequence, activatedMicros }) => ({
        key,
        shipId,
        mountId,
        sequence,
        activatedMicros,
      }),
    ),
  );
}
