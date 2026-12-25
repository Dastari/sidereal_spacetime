import { updatePart } from "./ship-parts-kept";
import { Range, type InferSchema, type ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { markShipFlightDirty } from "./construction-flight-dirty";
type Context = ReducerCtx<InferSchema<typeof world>>;
const encode = (v: unknown) =>
  JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
const identifier = (v: string) =>
  typeof v === "string" && v.length > 0 && v.length <= 160;
export interface FlightDamageEvent {
  id: string;
  shipId: string;
  fittingId: string;
  expectedFittingRevision: bigint;
  lossFraction: number;
  sourceEventId: string;
}
// Database row field order is not an event identity. Serialize only the public
// producer contract in a fixed order for queued and consumed replay checks.
function damagePayload(event: FlightDamageEvent) {
  return encode({
    id: event.id,
    shipId: event.shipId,
    fittingId: event.fittingId,
    expectedFittingRevision: event.expectedFittingRevision,
    lossFraction: event.lossFraction,
    sourceEventId: event.sourceEventId,
  });
}
/** Server-only event producer for future hit/lifecycle systems. This is not an
 * exported reducer and cannot be invoked with client-supplied damage values. */
export function queueFlightDamage(ctx: Context, event: FlightDamageEvent) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity))
    throw Error("Server flight damage producer only");
  if (
    !identifier(event.id) ||
    !identifier(event.sourceEventId) ||
    !identifier(event.shipId) ||
    !identifier(event.fittingId) ||
    !Number.isFinite(event.lossFraction) ||
    event.lossFraction <= 0 ||
    event.lossFraction > 1 ||
    event.expectedFittingRevision < 1n
  )
    throw Error("Bounded flight damage event required");
  const receipt = ctx.db.constructionFlightReceipt.id.find(
    JSON.stringify(["server-flight-damage", event.id]),
  );
  if (receipt) {
    if (JSON.parse(receipt.requestJson).event !== damagePayload(event))
      throw Error("Damage event payload conflict");
    return;
  }
  const prior = ctx.db.constructionFlightDamageEvent.id.find(event.id);
  if (prior) {
    if (damagePayload(prior) !== damagePayload(event))
      throw Error("Damage event payload conflict");
    return;
  }
  if (ctx.db.constructionFlightDamageEvent.count() >= 4096n)
    throw Error("Flight damage queue full");
  ctx.db.constructionFlightDamageEvent.insert({
    ...event,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
/** Consumption rechecks the exact fitting revision. A concurrent removal/refit
 * cannot redirect queued damage to a replacement or apply it twice. */
export function consumeFlightDamage(
  ctx: Context,
  correctLegacyLoss?: (
    event: FlightDamageEvent & { createdMicros: bigint },
    fitting: NonNullable<
      ReturnType<Context["db"]["constructionFlightFitting"]["id"]["find"]>
    >,
  ) => number,
) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity))
    throw Error("Server flight damage consumption only");
  const pending = [];
  for (const event of ctx.db.constructionFlightDamageEvent.by_created.filter(
    new Range<bigint>(),
  )) {
    pending.push(event);
    if (pending.length === 8) break;
  }
  for (const row of pending) {
    const { createdMicros: _, ...event } = row;
    const fitting = ctx.db.constructionFlightFitting.id.find(event.fittingId),
      binding = ctx.db.constructionFlightBinding.shipId.find(event.shipId);
    let result = "stale-fitting";
    let appliedLossFraction = event.lossFraction;
    if (
      Number.isFinite(event.lossFraction) &&
      event.lossFraction > 0 &&
      event.lossFraction <= 1 &&
      binding &&
      fitting?.shipId === event.shipId &&
      (fitting.kind === "actuator" || fitting.kind === "computer") &&
      fitting.installed &&
      Number.isFinite(fitting.availability) &&
      fitting.availability >= 0 &&
      fitting.availability <= 1 &&
      fitting.revision === event.expectedFittingRevision
    ) {
      appliedLossFraction =
        correctLegacyLoss?.(row, fitting) ?? event.lossFraction;
      if (
        !Number.isFinite(appliedLossFraction) ||
        appliedLossFraction < 0 ||
        appliedLossFraction > event.lossFraction
      )
        throw Error("Invalid legacy damage correction");
      updatePart(ctx.db, "constructionFlightFitting", {
        ...fitting,
        availability: fitting.availability * (1 - appliedLossFraction),
        revision: fitting.revision + 1n,
      });
      updatePart(ctx.db, "constructionFlightBinding", {
        ...binding,
        revision: binding.revision + 1n,
      });
      markShipFlightDirty(ctx, event.shipId);
      result = "applied";
    }
    ctx.db.constructionFlightReceipt.insert({
      id: JSON.stringify(["server-flight-damage", event.id]),
      owner: binding?.owner ?? ctx.databaseIdentity,
      requestJson: encode({
        event: damagePayload(event),
        result,
        appliedLossFraction,
        sourceCreatedMicros: row.createdMicros,
      }),
      instanceId: binding?.instanceId ?? event.shipId,
      shipId: event.shipId,
      stationId: binding?.stationId ?? "",
      revision: (binding?.revision ?? 0n) + (result === "applied" ? 1n : 0n),
    });
    ctx.db.constructionFlightDamageEvent.id.delete(event.id);
  }
  return pending.length;
}
