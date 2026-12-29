import { mayAboard } from "./ship-crew-access";
import { rememberedAccess } from "./access-marks";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { shownThrottles } from "./shown-figures";
import {
  activeCharacterFor,
  type ActiveCharacterReadDb,
} from "./active-character";
import {
  readGameShipInstance,
  GAME_OWNED_TEMPLATE_NAMESPACE,
  type GameShipAccessDatabase,
} from "./game-ship-access-authority";
import { flightFittings, shipPart } from "./ship-parts-kept";
import { t, type Infer } from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type {
  ConstructionFlightBindingRow,
  ConstructionFlightFittingRow,
} from "./construction-flight-resolver";
interface Find<T> {
  find(id: string): T | null | undefined;
}
interface Owned {
  owner: Identity;
}
export interface FlightViewContext {
  sender: Identity;
  db: {
    character: {
      by_owner: {
        filter(
          owner: Identity,
        ): Iterable<Owned & { id: string; connected: boolean; shipId: string }>;
      };
    };
    activeCharacterSession?: ActiveCharacterReadDb<
      Owned & { id: string; connected: boolean; shipId: string }
    >["activeCharacterSession"];
    constructionFlightBinding: {
      by_owner: {
        filter(owner: Identity): Iterable<ConstructionFlightBindingRow>;
      };
      shipId: Find<ConstructionFlightBindingRow>;
    };
    constructionFlightFitting: {
      by_ship: {
        filter(shipId: string): Iterable<ConstructionFlightFittingRow>;
      };
    };
    constructionInstance: {
      id: Find<
        Owned & {
          id: string;
          revision: bigint;
          workspaceId: string;
          blueprintSha256: string;
        }
      >;
    };
    constructionLocation: {
      characterId: Find<{
        visitId: string;
        revision: bigint;
        instanceId: string;
        deckId: string;
      }>;
    };
    constructionFlightReview: {
      characterId: Find<
        Owned & {
          visitId: string;
          instanceId: string;
          deckId: string;
          reviewAdmissionRevision: bigint;
        }
      >;
    };
    worldAdmission: {
      characterId: Find<Owned & { shipId: string; revision: bigint }>;
    };
    station: {
      id: Find<{
        id: string;
        shipId: string;
        operational: boolean;
        occupantId?: string;
      }>;
    };
    constructionPilotSeat: {
      characterId: Find<
        Owned & {
          stationId: string;
          shipId: string;
          deckId: string;
          revision: bigint;
          recoveryRequested: boolean;
        }
      >;
    };
  } & GameShipAccessDatabase &
    SwitchReadDatabase;
}
export type AcceptedFlightContext = {
  sender: Identity;
  db: Pick<
    FlightViewContext["db"],
    | "constructionLocation"
    | "constructionFlightReview"
    | "worldAdmission"
    | "constructionFlightBinding"
    | "constructionInstance"
  > &
    GameShipAccessDatabase;
};
function bounded<T>(rows: Iterable<T>, max: number): T[] | undefined {
  const out: T[] = [];
  for (const row of rows) {
    if (out.length === max) return;
    out.push(row);
  }
  return out;
}
function actor(ctx: FlightViewContext) {
  const a = activeCharacterFor<
    Owned & { id: string; connected: boolean; shipId: string }
  >(ctx.db, ctx.sender);
  return a?.connected && a.owner.isEqual(ctx.sender) ? a : undefined;
}
/** Accepted membership, not a capability grant. Revoked authoring access cannot
 * erase the saved return relation. Static review visits never pass this guard. */
export function hasAcceptedAuthoredFlight(
  ctx: AcceptedFlightContext,
  a: { id: string; shipId: string },
) {
  return !!rememberedAccess(
    ctx.db,
    ctx.sender,
    `flight|${a.id}|${a.shipId}`,
    () => findAcceptedFlight(ctx, a),
  );
}
function findAcceptedFlight(
  ctx: AcceptedFlightContext,
  a: { id: string; shipId: string },
) {
  const visit = ctx.db.constructionLocation.characterId.find(a.id),
    binding = ctx.db.constructionFlightBinding.shipId.find(a.shipId),
    { instance, access } = readGameShipInstance(ctx, a.shipId),
    yes = (keep: boolean) => ({ shipId: a.shipId, value: ACCEPTED, keep });
  if (instance?.workspaceId === GAME_OWNED_TEMPLATE_NAMESPACE)
    return visit &&
      binding &&
      binding.owner.isEqual(ctx.sender) &&
      binding.instanceId === a.shipId &&
      binding.deckId === visit.deckId &&
      binding.instanceRevision === instance.revision &&
      access(visit.deckId).readInterior
      ? yes(true)
      : undefined;
  const review = ctx.db.constructionFlightReview.characterId.find(a.id),
    admission = ctx.db.worldAdmission.characterId.find(a.id);
  return visit &&
    review &&
    admission &&
    binding &&
    instance &&
    review.owner.isEqual(ctx.sender) &&
    admission.owner.isEqual(ctx.sender) &&
    binding.owner.isEqual(ctx.sender) &&
    instance.owner.isEqual(ctx.sender) &&
    visit.visitId === review.visitId &&
    visit.instanceId === a.shipId &&
    review.instanceId === a.shipId &&
    visit.deckId === review.deckId &&
    visit.deckId === binding.deckId &&
    binding.instanceId === a.shipId &&
    binding.instanceRevision === instance.revision &&
    admission.shipId === a.shipId &&
    admission.revision === review.reviewAdmissionRevision
    ? yes(false)
    : undefined;
}
const ACCEPTED = {};
export const authoredFlightProjection = t.row("AuthoredFlightStatus", {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  stationRevision: t.u64(),
  deckId: t.string(),
  lifecycle: t.string(),
  revision: t.u64(),
  active: t.bool(),
  flightAdmitted: t.bool(),
  visitId: t.string(),
  visitRevision: t.u64(),
  admissionRevision: t.u64(),
  seatState: t.string(),
  seatRevision: t.u64(),
});
/** Root wraps this with auth.gameView. Fields are owned scalar state, never a
 * workspace document, another occupant identity, or an implicit control grant. */
export function ownAuthoredFlights(ctx: FlightViewContext) {
  const a = actor(ctx);
  if (!a) return [];
  const bindings = bounded(
    ctx.db.constructionFlightBinding.by_owner.filter(ctx.sender),
    64,
  );
  if (!bindings) return [];
  const visit = ctx.db.constructionLocation.characterId.find(a.id),
    admission = ctx.db.worldAdmission.characterId.find(a.id),
    seat = ctx.db.constructionPilotSeat.characterId.find(a.id),
    delegated =
      !bindings.some((b) => b.shipId === a.shipId) &&
      mayAboard(ctx as Parameters<typeof mayAboard>[0], a.id, a.shipId, "fly"),
    admitted = delegated || hasAcceptedAuthoredFlight(ctx, a);
  const visiting =
    delegated && ctx.db.constructionFlightBinding.shipId.find(a.shipId);
  if (visiting) bindings.push(visiting);
  return bindings
    .filter((b) => b === visiting || b.owner.isEqual(ctx.sender))
    .map((b) => {
      const s = ctx.db.station.id.find(b.stationId),
        i = ctx.db.constructionInstance.id.find(b.shipId);
      const currentVisit =
        visit?.instanceId === b.shipId &&
        visit.deckId === b.deckId &&
        a.shipId === b.shipId;
      const ownSeat =
        seat?.owner.isEqual(ctx.sender) &&
        seat.shipId === b.shipId &&
        seat.stationId === b.stationId;
      return {
        shipId: b.shipId,
        stationId: b.stationId,
        stationRevision: b.revision,
        deckId: b.deckId,
        lifecycle: b.lifecycle,
        revision: b.revision,
        active: !!(
          b.lifecycle === "active" &&
          s?.shipId === b.shipId &&
          s.operational &&
          i?.owner.isEqual(b.owner) &&
          i.revision === b.instanceRevision
        ),
        flightAdmitted: admitted && a.shipId === b.shipId,
        visitId: currentVisit ? visit.visitId : "",
        visitRevision: currentVisit ? visit.revision : 0n,
        admissionRevision: admission?.owner.isEqual(ctx.sender)
          ? admission.revision
          : 0n,
        seatState:
          ownSeat && seat
            ? seat.recoveryRequested
              ? "recovery-pending"
              : "seated"
            : "none",
        seatRevision: ownSeat && seat ? seat.revision : 0n,
      };
    });
}
export const authoredFlightFittingProjection = t.row("AuthoredFlightFitting", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  placedObjectId: t.string(),
  sourceDeviceId: t.string(),
  kind: t.string(),
});
/** Separate additive wire contract: existing clients retain the five-field
 * AuthoredFlightFitting projection while Systems subscribes to power state. */
export const authoredFlightPowerFittingProjection = t.row(
  "AuthoredFlightPowerFitting",
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    placedObjectId: t.string(),
    sourceDeviceId: t.string(),
    kind: t.string(),
    powered: t.bool(),
  },
);
function acceptedOwnerFittings(ctx: FlightViewContext) {
  const a = actor(ctx);
  return a && hasAcceptedAuthoredFlight(ctx, a)
    ? fittingsOf(ctx, a.shipId)
    : [];
}
const fittingsOf = (ctx: FlightViewContext, shipId: string) =>
  ownFittings(fittingRows(ctx, shipId), shipId);
const fittingRows = (ctx: FlightViewContext, shipId: string) =>
  flightFittings(
    ctx.db as unknown as Parameters<typeof flightFittings>[0],
    shipId,
  );
/** None of them when the list cannot be right. */
function ownFittings(rows: FittingRows, shipId: string): FittingRows {
  if (
    rows.length > 256 ||
    rows.some((r) => r.shipId !== shipId) ||
    new Set(rows.map((r) => r.id)).size !== rows.length ||
    new Set(rows.map((r) => r.sourceDeviceId)).size !== rows.length ||
    new Set(rows.map((r) => r.placedObjectId)).size !== rows.length
  )
    return [];
  return rows;
}
export function ownAuthoredFlightFittings(ctx: FlightViewContext) {
  return acceptedOwnerFittings(ctx).map(
    ({ id, shipId, placedObjectId, sourceDeviceId, kind }) => ({
      id,
      shipId,
      placedObjectId,
      sourceDeviceId,
      kind,
    }),
  );
}
type SwitchReadDatabase = {
  shipDeviceSwitch: {
    by_ship: {
      filter(shipId: string): Iterable<{ deviceId: string; enabled: boolean }>;
    };
  };
  shipPowerDevice: {
    id: { find(id: string): { mountId: string } | null | undefined };
  };
};
/** Mounts of this ship whose switch is off. */
function switchedOffMounts(db: SwitchReadDatabase, shipId: string) {
  const off = new Set<string>();
  for (const { deviceId, enabled } of db.shipDeviceSwitch.by_ship.filter(
    shipId,
  )) {
    const device = enabled ? undefined : db.shipPowerDevice.id.find(deviceId);
    if (device) off.add(device.mountId.replace(/^mount:/, ""));
  }
  return off;
}

/** `powered` is false for a fitting without power and for an engine that is switched off. */
export function ownAuthoredFlightPowerFittings(ctx: FlightViewContext) {
  const rows = acceptedOwnerFittings(ctx);
  if (!rows.length) return [];
  const off = switchedOffMounts(ctx.db, rows[0].shipId);
  return rows.map(
    ({ id, shipId, placedObjectId, sourceDeviceId, kind, powered }) => ({
      id,
      shipId,
      placedObjectId,
      sourceDeviceId,
      kind,
      powered: powered && !off.has(prefabSourceMountId(sourceDeviceId) ?? ""),
    }),
  );
}

import type { CompiledFlightRow } from "./construction-flight-compilation";
import {
  compiledCruiseSpeed,
  type CompiledFlightActuator,
} from "@sidereal/sim/flight-definition";
type PhysicalViewContext = FlightViewContext & {
  db: {
    constructionFlightCompiled: { shipId: Find<CompiledFlightRow> };
    constructionFlightDirty: { shipId: Find<{ shipId: string }> };
  };
};
export const authoredFlightPhysicsProjection = t.row("AuthoredFlightPhysics", {
  shipId: t.string().primaryKey(),
  revision: t.u64(),
  status: t.string(),
  reason: t.string(),
  massKg: t.f64(),
  centerX: t.f64(),
  centerY: t.f64(),
  inertiaKgM2: t.f64(),
  envelopeJson: t.string(),
  definitionHash: t.string(),
});
/** Existing ships retain their cached flight rows until physical inputs
 * change. Derive the same limit for those rows without rewriting a pin. */
function ownerEnvelope(c: CompiledFlightRow | null | undefined) {
  if (c?.status !== "ready") return "null";
  try {
    const envelope = JSON.parse(c.envelopeJson);
    if (envelope.cruiseSpeed !== undefined) return c.envelopeJson;
    const actuators = JSON.parse(c.actuatorsJson);
    if (!Array.isArray(actuators) || actuators.length > 256) return "null";
    return JSON.stringify({
      ...envelope,
      cruiseSpeed: compiledCruiseSpeed(actuators),
    });
  } catch {
    return "null";
  }
}
/** Owner-visible even before successful admission, so invalid definitions have
 * a visible reason. This is not a passenger or exterior telemetry projection. */
export function ownAuthoredFlightPhysics(ctx: PhysicalViewContext) {
  if (!actor(ctx)) return [];
  const bindings = bounded(
    ctx.db.constructionFlightBinding.by_owner.filter(ctx.sender),
    64,
  );
  if (!bindings) return [];
  return bindings
    .filter((b) => b.owner.isEqual(ctx.sender))
    .map((b) => {
      const c = ctx.db.constructionFlightCompiled.shipId.find(b.shipId),
        pending = !!ctx.db.constructionFlightDirty.shipId.find(b.shipId);
      return {
        shipId: b.shipId,
        revision: c?.revision ?? 0n,
        status: pending ? "pending" : (c?.status ?? "pending"),
        reason: pending || !c ? "flight-compilation-pending" : c.reason,
        massKg: c?.massKg ?? 0,
        centerX: c?.centerX ?? 0,
        centerY: c?.centerY ?? 0,
        inertiaKgM2: c?.inertiaKgM2 ?? 0,
        envelopeJson: ownerEnvelope(c),
        definitionHash: c?.definitionHash ?? "",
      };
    });
}
export const authoredFlightActuatorProjection = t.row(
  "AuthoredFlightActuator",
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    placedObjectId: t.string(),
    x: t.f64(),
    y: t.f64(),
    nozzleX: t.f64(),
    nozzleY: t.f64(),
    height: t.f64(),
    exhaustX: t.f64(),
    exhaustY: t.f64(),
    /** Achieved 0..1, in whole percent. */
    throttle: t.f64(),
  },
);
type FittingRows = ReturnType<typeof flightFittings>;
type ShownEngine = Omit<
  Infer<typeof authoredFlightActuatorProjection>,
  "throttle"
>;
/** The installed engines of a ship as last compiled, for each kept row of it (ship-parts-kept.ts). A
 * pilot asks at every step of a flight, and they are the same for hours (#616). */
const enginesOf = new WeakMap<
  object,
  { fittings: FittingRows; engines: readonly ShownEngine[] }
>();
function installedEngines(
  shipId: string,
  compiled: CompiledFlightRow,
  fittings: FittingRows,
): readonly ShownEngine[] {
  const known = enginesOf.get(compiled);
  if (known?.fittings === fittings) return known.engines;
  let actuators: CompiledFlightActuator[] = [];
  try {
    actuators = JSON.parse(compiled.actuatorsJson) as CompiledFlightActuator[];
  } catch {
    // Unreadable: no engines are shown.
  }
  if (!Array.isArray(actuators) || actuators.length > 256) actuators = [];
  const installed = new Map(
      ownFittings(fittings, shipId).map((f) => [f.id, f.installed]),
    ),
    engines = actuators
      .filter((a) => installed.get(a.id))
      .map((device) => ({
        id: device.id,
        shipId,
        placedObjectId: device.placedObjectId,
        x: device.x,
        y: device.y,
        nozzleX: device.nozzleX,
        nozzleY: device.nozzleY,
        height: device.height,
        exhaustX: device.exhaustX,
        exhaustY: device.exhaustY,
      }));
  enginesOf.set(compiled, { fittings, engines });
  return engines;
}
export function ownAuthoredFlightActuators(ctx: PhysicalViewContext) {
  const a = actor(ctx);
  if (
    !a ||
    !hasAcceptedAuthoredFlight(ctx, a) ||
    ctx.db.constructionFlightDirty.shipId.find(a.shipId)
  )
    return [];
  const c = shipPart(
    ctx.db as Parameters<typeof shipPart<"constructionFlightCompiled">>[0],
    "constructionFlightCompiled",
    a.shipId,
  );
  if (c?.status !== "ready") return [];
  const throttleOf = shownThrottles(ctx.db, a.shipId);
  return installedEngines(a.shipId, c, fittingRows(ctx, a.shipId)).map(
    (engine) => ({ ...engine, throttle: throttleOf(engine.id) }),
  );
}
