import type { Infer } from "spacetimedb/server";
import type {
  constructionFlightBinding,
  constructionFlightFitting,
} from "./construction-flight-tables";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import {
  type CompiledFlightActuator,
  type CompiledFlightComputer,
  type CompiledFlightHull,
} from "@sidereal/sim/flight-definition";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import {
  PREFAB_FLIGHT_DEFINITION,
  PREFAB_FLIGHT_PROFILE,
} from "@sidereal/sim/prefab-flight";
/** Prefab physical definitions pair `prefab-component:<id>` with `prefab-fitting:<id>`. */
const prefabFittingFor = (definitionId: string) =>
  definitionId.startsWith("prefab-component:")
    ? "prefab-fitting:" + definitionId.slice("prefab-component:".length)
    : null;
import type { CompiledFlightRow } from "./construction-flight-compilation";
import { deepFreeze } from "./ship-rest";
export type ConstructionFlightBindingRow = Infer<
  typeof constructionFlightBinding.rowType
>;
export type ConstructionFlightFittingRow = Infer<
  typeof constructionFlightFitting.rowType
>;
export interface FlightDefinitionReader {
  binding(shipId: string): ConstructionFlightBindingRow | undefined | null;
  constructionInstanceExists(shipId: string): boolean;
  currentInstanceRevision(instanceId: string): bigint | undefined;
  fittings(shipId: string): Iterable<ConstructionFlightFittingRow>;
  compiled(shipId: string): CompiledFlightRow | undefined | null;
  dirty(shipId: string): boolean;
}
interface ParsedCompiledJson {
  readonly centerX: number;
  readonly centerY: number;
  readonly hullJson: string;
  readonly actuatorsJson: string;
  readonly computersJson: string;
  readonly envelopeJson: string;
  readonly hull: CompiledFlightHull;
  readonly actuators: readonly CompiledFlightActuator[];
  readonly computers: readonly CompiledFlightComputer[];
  readonly envelope: FlightEnvelope;
}
const PARSED_COMPILED = new Map<string, ParsedCompiledJson>();

function parseCompiledJson(
  compiled: CompiledFlightRow,
  skipDevices: boolean,
): {
  hull: CompiledFlightHull;
  actuators: readonly CompiledFlightActuator[];
  computers: readonly CompiledFlightComputer[];
  envelope: FlightEnvelope | null;
} {
  if (!skipDevices) {
    const key = `${compiled.shipId}|${compiled.revision}|${compiled.inputHash}|${compiled.definitionHash}`;
    const cached = PARSED_COMPILED.get(key);
    if (
      cached &&
      cached.centerX === compiled.centerX &&
      cached.centerY === compiled.centerY &&
      cached.hullJson === compiled.hullJson &&
      cached.actuatorsJson === compiled.actuatorsJson &&
      cached.computersJson === compiled.computersJson &&
      cached.envelopeJson === compiled.envelopeJson
    )
      return cached;
  }
  const hull = JSON.parse(compiled.hullJson) as CompiledFlightHull;
  if (
    !hull ||
    ![
      hull.radius,
      hull.halfLength,
      hull.lateralOffset,
      hull.longitudinalOffset,
      hull.authoredMidpointX,
      hull.authoredMidpointY,
    ].every(Number.isFinite) ||
    hull.lateralOffset !== hull.authoredMidpointX - compiled.centerX ||
    hull.longitudinalOffset !== hull.authoredMidpointY - compiled.centerY
  )
    throw Error("invalid-compiled-flight-hull");
  if (skipDevices) {
    return {
      hull: deepFreeze(hull),
      actuators: [],
      computers: [],
      envelope: null,
    };
  }
  const actuators = JSON.parse(
    compiled.actuatorsJson,
  ) as CompiledFlightActuator[];
  const computers = JSON.parse(
    compiled.computersJson,
  ) as CompiledFlightComputer[];
  if (
    !Array.isArray(actuators) ||
    !Array.isArray(computers) ||
    actuators.length > 256 ||
    computers.length > 256
  )
    throw Error("invalid-compiled-flight-devices");
  const envelope = JSON.parse(compiled.envelopeJson) as FlightEnvelope;
  const key = `${compiled.shipId}|${compiled.revision}|${compiled.inputHash}|${compiled.definitionHash}`;
  if (PARSED_COMPILED.size >= 512) PARSED_COMPILED.clear();
  const entry: ParsedCompiledJson = deepFreeze({
    centerX: compiled.centerX,
    centerY: compiled.centerY,
    hullJson: compiled.hullJson,
    actuatorsJson: compiled.actuatorsJson,
    computersJson: compiled.computersJson,
    envelopeJson: compiled.envelopeJson,
    hull,
    actuators,
    computers,
    envelope,
  });
  PARSED_COMPILED.set(key, entry);
  return entry;
}

/** Current binding and compiled state are both required. A missing authored
 * installation can be migrated explicitly; it never selects a stock fixture. */
export function resolveShipFlightDefinition(
  db: FlightDefinitionReader,
  shipId: string,
) {
  const binding = db.binding(shipId),
    compiled = db.compiled(shipId);
  let reason = "";
  // Prefab bindings are written only by trusted prefab installation; their pin is the
  // prefab physical catalog hash, compared with the compiled definition hash below.
  const prefab =
    !!binding &&
    binding.definitionId === PREFAB_FLIGHT_DEFINITION &&
    /^[0-9a-f]{64}$/.test(binding.definitionSha256);
  if (!binding) reason = "missing-authored-flight-binding";
  else if (
    binding.shipId !== shipId ||
    binding.instanceId !== shipId ||
    binding.instanceRevision !== db.currentInstanceRevision(shipId) ||
    // Only trusted prefab installations resolve (the Wayfarer pins were retired).
    !prefab
  )
    reason = "authored-flight-definition-mismatch";
  else if (!["active", "installed-dormant"].includes(binding.lifecycle))
    reason = "invalid-flight-lifecycle";
  if (!compiled)
    return {
      status: "invalid" as const,
      reason: reason || "flight-compilation-pending",
    };
  const rows: ConstructionFlightFittingRow[] = [];
  const rowIds = new Set<string>();
  const placedIds = new Set<string>();
  const sourceIds = new Set<string>();
  const byId = new Map<string, ConstructionFlightFittingRow>();
  let invalidFittings = false;
  for (const r of db.fittings(shipId)) {
    if (rows.length === 256) {
      reason = "flight-fitting-budget";
      break;
    }
    rows.push(r);
    if (
      !invalidFittings &&
      (r.shipId !== shipId ||
        !r.id ||
        !r.placedObjectId ||
        !r.sourceDeviceId ||
        !Number.isFinite(r.availability) ||
        r.availability < 0 ||
        r.availability > 1 ||
        !Number.isInteger(r.definitionRevision) ||
        r.definitionRevision < 1 ||
        rowIds.has(r.id) ||
        placedIds.has(r.placedObjectId) ||
        sourceIds.has(r.sourceDeviceId))
    ) {
      invalidFittings = true;
    } else {
      rowIds.add(r.id);
      placedIds.add(r.placedObjectId);
      sourceIds.add(r.sourceDeviceId);
      byId.set(r.id, r);
    }
  }
  if (invalidFittings) reason = "invalid-flight-fittings";
  if (db.dirty(shipId)) reason = reason || "flight-compilation-pending";
  if (compiled.status !== "ready")
    reason = reason || compiled.reason || "flight-compilation-rejected";
  if (compiled.definitionHash !== binding!.definitionSha256)
    reason = reason || "physical-definition-catalog-mismatch";
  if (
    compiled.shipId !== shipId ||
    ![
      compiled.massKg,
      compiled.centerX,
      compiled.centerY,
      compiled.inertiaKgM2,
    ].every(Number.isFinite) ||
    compiled.massKg <= 0 ||
    compiled.inertiaKgM2 <= 0
  )
    return {
      status: "invalid" as const,
      reason: reason || "missing-valid-flight-inertia",
    };
  try {
    const parsed = parseCompiledJson(compiled, Boolean(reason));
    const hull = parsed.hull;
    let actuators = parsed.actuators;
    let computers = parsed.computers;
    const validateDevice = (
      device: CompiledFlightActuator | CompiledFlightComputer,
    ): boolean => {
      const fitting = byId.get(device.id);
      const physical =
        device.definitionRevision === 1 && prefabFittingFor(device.definitionId)
          ? { fittingDefinitionId: prefabFittingFor(device.definitionId)! }
          : undefined;
      if (
        !physical ||
        !("fittingDefinitionId" in physical) ||
        physical.fittingDefinitionId !== fitting?.definitionId ||
        !fitting ||
        fitting.placedObjectId !== device.placedObjectId ||
        fitting.definitionRevision !== device.definitionRevision ||
        !fitting.installed
      ) {
        reason = "stale-compiled-flight-device";
        return false;
      }
      // Compiled availability is the fitting's availability times its resource supply. Wayfarer
      // supply is always full; a prefab actuator may be supply-limited (no propellant or power,
      // `prefab-flight-supply.ts`), never above its fitting.
      const fittingAvailability = fitting.powered ? fitting.availability : 0;
      if (
        "availability" in device &&
        (prefab
          ? !(device.availability <= fittingAvailability) ||
            (device.availability < fittingAvailability &&
              device.availability !== 0)
          : device.availability !== fittingAvailability)
      ) {
        reason = "stale-compiled-flight-availability";
        return false;
      }
      return true;
    };
    let ok = true;
    for (const device of actuators) {
      if (!validateDevice(device)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      for (const device of computers) {
        if (!validateDevice(device)) break;
      }
    }
    if (reason) {
      actuators = [];
      computers = [];
    }
    const computer =
      computers.find(
        (c) => c.installed && c.powered && byId.get(c.id)?.powered,
      ) ?? computers.find((c) => c.installed);
    return {
      status: reason
        ? ("rejected" as const)
        : binding?.lifecycle === "active"
          ? ("ready" as const)
          : ("dormant" as const),
      reason,
      kind: "construction" as const,
      mass: {
        massKg: compiled.massKg,
        centerX: compiled.centerX,
        centerY: compiled.centerY,
        inertiaKgM2: compiled.inertiaKgM2,
      },
      hull,
      profile: PREFAB_FLIGHT_PROFILE,
      speed: SHIP_FLIGHT_SPEED,
      envelope:
        reason || !parsed.envelope
          ? {
              forward: 0,
              reverse: 0,
              left: 0,
              right: 0,
              angularPositive: 0,
              angularNegative: 0,
            }
          : parsed.envelope,
      stationId: binding?.stationId ?? "",
      deckId: binding?.deckId ?? "",
      computer: {
        id: computer?.id ?? "",
        installed: !!computer,
        powered:
          !reason &&
          binding?.lifecycle === "active" &&
          !!computer?.powered &&
          !!byId.get(computer.id)?.powered,
      },
      actuators: actuators.map((a) => ({
        ...a,
        sourceDeviceId: byId.get(a.id)!.sourceDeviceId,
      })),
    };
  } catch (error) {
    return {
      status: "invalid" as const,
      reason: String(error instanceof Error ? error.message : error),
    };
  }
}

const KEPT = new WeakMap<
  CompiledFlightRow,
  {
    binding: unknown;
    fittings: unknown;
    instanceRevision: bigint | undefined;
    definition: ReturnType<typeof resolveShipFlightDefinition>;
  }
>();
/** The same answer without working it out again while the reader gives the very same rows, as
 * ship-parts-kept.ts does for a world step (#616). The answer depends on nothing else. */
export function keptFlightDefinition(
  db: FlightDefinitionReader,
  shipId: string,
) {
  const compiled = db.compiled(shipId);
  if (!compiled || db.dirty(shipId))
    return resolveShipFlightDefinition(db, shipId);
  const binding = db.binding(shipId),
    fittings = db.fittings(shipId),
    instanceRevision = db.currentInstanceRevision(shipId),
    known = KEPT.get(compiled);
  if (
    known &&
    known.binding === binding &&
    known.fittings === fittings &&
    known.instanceRevision === instanceRevision
  )
    return known.definition;
  const definition = deepFreeze(resolveShipFlightDefinition(db, shipId));
  KEPT.set(compiled, { binding, fittings, instanceRevision, definition });
  return definition;
}
