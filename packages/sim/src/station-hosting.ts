/**
 * Pure deterministic domain rules for server-authoritative space station hosting,
 * public/staff/lessee/respawn room admission, shop/locker commerce policies, and
 * spatially bounded container root queries (#246).
 *
 * No SpacetimeDB, DOM, or I/O imports. All authority checks live in `@sidereal/world`
 * and delegate policy evaluation here.
 */

export const STATION_TEMPLATE_SCHEMA = "sidereal.station-template.v1" as const;

export const STATION_HOSTING_LIMITS = Object.freeze({
  defaultMaxRootsPerQuery: 32,
  maxAllowedRootsPerQuery: 96,
  defaultQueryRadiusM: 12,
  defaultDockingRadiusM: 250,
  minDockingRadiusM: 10,
  maxDockingRadiusM: 5000,
  maxSystemCoordM: 1e11,
  maxUnitPriceCredits: 1_000_000_000n,
  maxPurchaseQuantity: 64,
  maxRoomsPerStation: 128,
  maxContainerPoliciesPerStation: 512,
});

export type StationRoomAccessPolicy = "public" | "staff" | "lessee" | "respawn";

export type StationActorRole = "visitor" | "lessee" | "staff";

export type StationAdmissionSource = "dock" | "eva" | "respawn";

export type StationContainerTransferPolicy =
  "free" | "read_only" | "purchase" | "lessee_only" | "staff_only";

export type StationTransferIntent =
  "take" | "place" | "purchase" | "restock" | "staff_remove";

export interface HostedStationDefinition {
  readonly stationId: string;
  readonly constructionInstanceId: string;
  readonly systemId: string;
  readonly templateId: string;
  readonly templateRevision: string;
  readonly name: string;
  readonly factionId: string;
  readonly positionM: readonly [number, number];
  readonly dockingRadiusM: number;
  readonly maxRootsPerQuery: number;
  /** Hosted stations are always static non-flight installations (no engine compilation). */
  readonly staticNonFlight: true;
  readonly starterRespawn?: boolean;
}

export interface HostedStationValidationInput extends Omit<
  HostedStationDefinition,
  "staticNonFlight"
> {
  readonly staticNonFlight: boolean;
  /** Must be false; flight-bound ships cannot be hosted as static stations. */
  readonly hasFlightBinding?: boolean;
}

export interface StationRoomPolicyRecord {
  readonly stationId: string;
  readonly roomId: string;
  readonly accessPolicy: StationRoomAccessPolicy;
  readonly lesseeCharacterId?: string;
}

export interface StationContainerPolicyRecord {
  readonly containerId: string;
  readonly stationId: string;
  readonly roomId: string;
  readonly transferPolicy: StationContainerTransferPolicy;
  readonly unitPriceCredits: bigint;
  readonly lesseeCharacterId?: string;
}

export type StationPolicyValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string };

export interface StationRoomAccessResult {
  readonly allowed: boolean;
  readonly reason: string;
}

export interface StationContainerTransferInput {
  readonly transferPolicy: StationContainerTransferPolicy;
  readonly roomAccessPolicy: StationRoomAccessPolicy;
  readonly roomLesseeCharacterId?: string;
  readonly containerLesseeCharacterId?: string;
  readonly actorCharacterId: string;
  readonly actorRole: StationActorRole;
  readonly admittedVia?: StationAdmissionSource;
  readonly intent: StationTransferIntent;
  readonly unitPriceCredits: bigint;
  readonly quantity?: number;
  readonly actorBalanceCredits?: bigint;
}

export type StationContainerTransferErrorCode =
  | "room-access-denied"
  | "read-only"
  | "purchase-required"
  | "not-for-sale"
  | "invalid-price"
  | "invalid-quantity"
  | "insufficient-credits"
  | "lessee-only"
  | "staff-only"
  | "invalid-policy";

export type StationContainerTransferDecision =
  | {
      readonly ok: true;
      readonly totalPriceCredits: bigint;
      readonly remainingBalanceCredits?: bigint;
    }
  | {
      readonly ok: false;
      readonly code: StationContainerTransferErrorCode;
      readonly message: string;
    };

export interface SpatialStationRoot {
  readonly containerId: string;
  readonly accessX: number;
  readonly accessY: number;
  readonly accessZ: number;
}

export interface BoundedStationRootSelectionOptions {
  readonly actorX: number;
  readonly actorY: number;
  readonly actorZ?: number;
  readonly maxRadiusM?: number;
  readonly maxRoots?: number;
}

const VALID_ID_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;

const ROOM_ACCESS_POLICIES = new Set<StationRoomAccessPolicy>([
  "public",
  "staff",
  "lessee",
  "respawn",
]);

const ACTOR_ROLES = new Set<StationActorRole>(["visitor", "lessee", "staff"]);

const ADMISSION_SOURCES = new Set<StationAdmissionSource>([
  "dock",
  "eva",
  "respawn",
]);

const CONTAINER_TRANSFER_POLICIES = new Set<StationContainerTransferPolicy>([
  "free",
  "read_only",
  "purchase",
  "lessee_only",
  "staff_only",
]);

export function isStationRoomAccessPolicy(
  value: string,
): value is StationRoomAccessPolicy {
  return ROOM_ACCESS_POLICIES.has(value as StationRoomAccessPolicy);
}

export function isStationActorRole(value: string): value is StationActorRole {
  return ACTOR_ROLES.has(value as StationActorRole);
}

export function isStationAdmissionSource(
  value: string,
): value is StationAdmissionSource {
  return ADMISSION_SOURCES.has(value as StationAdmissionSource);
}

export function isStationContainerTransferPolicy(
  value: string,
): value is StationContainerTransferPolicy {
  return CONTAINER_TRANSFER_POLICIES.has(
    value as StationContainerTransferPolicy,
  );
}

function validId(value: string): boolean {
  return typeof value === "string" && VALID_ID_RE.test(value);
}

function validOptionalId(value: string | undefined): boolean {
  return value === undefined || value === "" || validId(value);
}

export function validateHostedStationDefinition(
  def: HostedStationValidationInput,
): StationPolicyValidationResult {
  if (!def.staticNonFlight || def.hasFlightBinding) {
    return {
      ok: false,
      code: "flight-binding-forbidden",
      message:
        "Hosted stations must be static non-flight instances without a flight binding",
    };
  }
  if (!validId(def.stationId)) {
    return {
      ok: false,
      code: "invalid-station-id",
      message: "Invalid stationId",
    };
  }
  if (!validId(def.constructionInstanceId)) {
    return {
      ok: false,
      code: "invalid-instance-id",
      message: "Invalid constructionInstanceId",
    };
  }
  if (!validId(def.systemId)) {
    return {
      ok: false,
      code: "invalid-system-id",
      message: "Invalid systemId",
    };
  }
  if (!validId(def.templateId)) {
    return {
      ok: false,
      code: "invalid-template-id",
      message: "Invalid templateId",
    };
  }
  if (!validId(def.templateRevision)) {
    return {
      ok: false,
      code: "invalid-template-revision",
      message: "Invalid templateRevision",
    };
  }
  const trimmedName = typeof def.name === "string" ? def.name.trim() : "";
  if (trimmedName.length < 1 || trimmedName.length > 80) {
    return {
      ok: false,
      code: "invalid-name",
      message: "Station name must be 1-80 characters",
    };
  }
  if (!validId(def.factionId)) {
    return {
      ok: false,
      code: "invalid-faction-id",
      message: "Invalid factionId",
    };
  }
  if (
    !Array.isArray(def.positionM) ||
    def.positionM.length !== 2 ||
    !def.positionM.every(
      (coord) =>
        Number.isFinite(coord) &&
        Math.abs(coord) <= STATION_HOSTING_LIMITS.maxSystemCoordM,
    )
  ) {
    return {
      ok: false,
      code: "invalid-position",
      message: "Station coordinates must be finite and within system bounds",
    };
  }
  if (
    !Number.isFinite(def.dockingRadiusM) ||
    def.dockingRadiusM < STATION_HOSTING_LIMITS.minDockingRadiusM ||
    def.dockingRadiusM > STATION_HOSTING_LIMITS.maxDockingRadiusM
  ) {
    return {
      ok: false,
      code: "invalid-docking-radius",
      message: `dockingRadiusM must be in [${STATION_HOSTING_LIMITS.minDockingRadiusM}, ${STATION_HOSTING_LIMITS.maxDockingRadiusM}]`,
    };
  }
  if (
    !Number.isInteger(def.maxRootsPerQuery) ||
    def.maxRootsPerQuery < 1 ||
    def.maxRootsPerQuery > STATION_HOSTING_LIMITS.maxAllowedRootsPerQuery
  ) {
    return {
      ok: false,
      code: "invalid-max-roots",
      message: `maxRootsPerQuery must be an integer in [1, ${STATION_HOSTING_LIMITS.maxAllowedRootsPerQuery}]`,
    };
  }
  return { ok: true };
}

export function validateStationRoomPolicy(
  policy: StationRoomPolicyRecord,
): StationPolicyValidationResult {
  if (!validId(policy.stationId)) {
    return {
      ok: false,
      code: "invalid-station-id",
      message: "Invalid stationId",
    };
  }
  if (!validId(policy.roomId)) {
    return {
      ok: false,
      code: "invalid-room-id",
      message: "Invalid roomId",
    };
  }
  if (!isStationRoomAccessPolicy(policy.accessPolicy)) {
    return {
      ok: false,
      code: "invalid-room-policy",
      message: `Unsupported room access policy: ${String(policy.accessPolicy)}`,
    };
  }
  if (!validOptionalId(policy.lesseeCharacterId)) {
    return {
      ok: false,
      code: "invalid-lessee-id",
      message: "Invalid lesseeCharacterId",
    };
  }
  return { ok: true };
}

export function validateStationContainerPolicy(
  policy: StationContainerPolicyRecord,
): StationPolicyValidationResult {
  if (!validId(policy.containerId)) {
    return {
      ok: false,
      code: "invalid-container-id",
      message: "Invalid containerId",
    };
  }
  if (!validId(policy.stationId)) {
    return {
      ok: false,
      code: "invalid-station-id",
      message: "Invalid stationId",
    };
  }
  if (!validId(policy.roomId)) {
    return {
      ok: false,
      code: "invalid-room-id",
      message: "Invalid roomId",
    };
  }
  if (!isStationContainerTransferPolicy(policy.transferPolicy)) {
    return {
      ok: false,
      code: "invalid-transfer-policy",
      message: `Unsupported container transfer policy: ${String(policy.transferPolicy)}`,
    };
  }
  if (!validOptionalId(policy.lesseeCharacterId)) {
    return {
      ok: false,
      code: "invalid-lessee-id",
      message: "Invalid lesseeCharacterId",
    };
  }
  if (
    typeof policy.unitPriceCredits !== "bigint" ||
    policy.unitPriceCredits < 0n
  ) {
    return {
      ok: false,
      code: "invalid-price",
      message: "unitPriceCredits must be a non-negative integer",
    };
  }
  if (policy.transferPolicy === "purchase") {
    if (
      policy.unitPriceCredits <= 0n ||
      policy.unitPriceCredits > STATION_HOSTING_LIMITS.maxUnitPriceCredits
    ) {
      return {
        ok: false,
        code: "invalid-price",
        message: `Purchase container unitPriceCredits must be in [1, ${STATION_HOSTING_LIMITS.maxUnitPriceCredits}]`,
      };
    }
  } else if (policy.unitPriceCredits !== 0n) {
    return {
      ok: false,
      code: "invalid-price",
      message: "Non-purchase containers must have unitPriceCredits of 0",
    };
  }
  return { ok: true };
}

export function isWithinStationProximity(
  actorPosM: readonly [number, number],
  stationPosM: readonly [number, number],
  dockingRadiusM: number,
): boolean {
  if (
    !Number.isFinite(actorPosM[0]) ||
    !Number.isFinite(actorPosM[1]) ||
    !Number.isFinite(stationPosM[0]) ||
    !Number.isFinite(stationPosM[1]) ||
    !Number.isFinite(dockingRadiusM) ||
    dockingRadiusM <= 0
  ) {
    return false;
  }
  return (
    Math.hypot(actorPosM[0] - stationPosM[0], actorPosM[1] - stationPosM[1]) <=
    dockingRadiusM + 1e-6
  );
}

/**
 * Deterministic room access check for hosted stations.
 *
 * - `public`: any admitted actor (`visitor`, `lessee`, `staff`)
 * - `staff`: station `staff` only
 * - `lessee`: station `staff` or the assigned `lesseeCharacterId`
 * - `respawn`: station `staff` or an actor admitted via `"respawn"` (one-way respawn room)
 */
export function canAccessStationRoom(
  policy: StationRoomAccessPolicy,
  actorRole: StationActorRole,
  lesseeCharacterId: string | undefined,
  actorCharacterId: string,
  admittedVia?: StationAdmissionSource,
): StationRoomAccessResult {
  if (!isStationRoomAccessPolicy(policy) || !isStationActorRole(actorRole)) {
    return { allowed: false, reason: "invalid-policy" };
  }
  if (!actorCharacterId) {
    return { allowed: false, reason: "missing-actor" };
  }
  if (actorRole === "staff") {
    return { allowed: true, reason: "staff-access" };
  }
  switch (policy) {
    case "public":
      return { allowed: true, reason: "public-room" };
    case "staff":
      return { allowed: false, reason: "staff-only" };
    case "lessee":
      if (lesseeCharacterId && lesseeCharacterId === actorCharacterId) {
        return { allowed: true, reason: "lessee-access" };
      }
      return { allowed: false, reason: "lessee-only" };
    case "respawn":
      if (admittedVia === "respawn") {
        return { allowed: true, reason: "respawn-access" };
      }
      return { allowed: false, reason: "respawn-only" };
  }
}

/**
 * Deterministic container/shop/locker commerce and transfer policy evaluation.
 *
 * Enforces room access first, then container transfer policy:
 * - `read_only`: denies free take/place by visitors/lessees; allows staff `restock`/`staff_remove`.
 * - `purchase`: denies free take/place via standard cargo transfer; validates price > 0,
 *   quantity, sufficient credit balance, and computes remaining balance for `purchase`;
 *   allows staff `restock`/`staff_remove`.
 * - `lessee_only`: allows only assigned lessee (container lessee or room lessee) or staff.
 * - `staff_only`: allows only station staff.
 * - `free`: allows admitted actors in an accessible room.
 */
export function evaluateStationContainerTransfer(
  input: StationContainerTransferInput,
): StationContainerTransferDecision {
  if (!isStationContainerTransferPolicy(input.transferPolicy)) {
    return {
      ok: false,
      code: "invalid-policy",
      message: "Invalid container transfer policy",
    };
  }
  const room = canAccessStationRoom(
    input.roomAccessPolicy,
    input.actorRole,
    input.roomLesseeCharacterId,
    input.actorCharacterId,
    input.admittedVia,
  );
  if (!room.allowed) {
    return {
      ok: false,
      code: "room-access-denied",
      message: `Room access denied (${room.reason})`,
    };
  }

  if (input.intent === "restock" || input.intent === "staff_remove") {
    if (input.actorRole !== "staff") {
      return {
        ok: false,
        code: "staff-only",
        message: "Station staff authorization required for restock or removal",
      };
    }
    return { ok: true, totalPriceCredits: 0n };
  }

  if (input.intent === "purchase") {
    if (input.transferPolicy !== "purchase") {
      return {
        ok: false,
        code: "not-for-sale",
        message: "Container items are not configured for purchase",
      };
    }
    if (
      typeof input.unitPriceCredits !== "bigint" ||
      input.unitPriceCredits <= 0n ||
      input.unitPriceCredits > STATION_HOSTING_LIMITS.maxUnitPriceCredits
    ) {
      return {
        ok: false,
        code: "invalid-price",
        message: "Purchase item price must be positive and within limits",
      };
    }
    const quantity = input.quantity ?? 1;
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > STATION_HOSTING_LIMITS.maxPurchaseQuantity
    ) {
      return {
        ok: false,
        code: "invalid-quantity",
        message: `Purchase quantity must be an integer in [1, ${STATION_HOSTING_LIMITS.maxPurchaseQuantity}]`,
      };
    }
    const totalPriceCredits = input.unitPriceCredits * BigInt(quantity);
    if (
      typeof input.actorBalanceCredits !== "bigint" ||
      input.actorBalanceCredits < 0n ||
      input.actorBalanceCredits < totalPriceCredits
    ) {
      return {
        ok: false,
        code: "insufficient-credits",
        message: "Insufficient credits for purchase",
      };
    }
    return {
      ok: true,
      totalPriceCredits,
      remainingBalanceCredits: input.actorBalanceCredits - totalPriceCredits,
    };
  }

  // Standard free cargo transfer intents ("take" | "place")
  switch (input.transferPolicy) {
    case "read_only":
      return {
        ok: false,
        code: "read-only",
        message:
          "Display container is read-only; free take or place is not permitted",
      };
    case "purchase":
      return {
        ok: false,
        code: "purchase-required",
        message:
          input.intent === "take"
            ? "Shop items must be purchased; free take is not permitted"
            : "Shop containers cannot be modified via free transfer; use staff restock",
      };
    case "staff_only":
      if (input.actorRole !== "staff") {
        return {
          ok: false,
          code: "staff-only",
          message: "Container is restricted to station staff",
        };
      }
      return { ok: true, totalPriceCredits: 0n };
    case "lessee_only": {
      if (input.actorRole === "staff") {
        return { ok: true, totalPriceCredits: 0n };
      }
      const effectiveLessee =
        input.containerLesseeCharacterId || input.roomLesseeCharacterId || "";
      if (effectiveLessee && effectiveLessee === input.actorCharacterId) {
        return { ok: true, totalPriceCredits: 0n };
      }
      return {
        ok: false,
        code: "lessee-only",
        message: "Container is restricted to its assigned lessee",
      };
    }
    case "free":
      return { ok: true, totalPriceCredits: 0n };
  }
}

/**
 * Spatial proximity bounding for multi-shop station container views.
 *
 * Allows a hosted station deck to host >96 container roots across multiple shops
 * while strictly capping per-view root evaluation work to the nearest bounded subset
 * around the actor's standing position.
 */
export function selectBoundedStationRoots<T extends SpatialStationRoot>(
  roots: readonly T[],
  options: BoundedStationRootSelectionOptions,
): T[] {
  const { actorX, actorY, actorZ } = options;
  if (!Number.isFinite(actorX) || !Number.isFinite(actorY)) return [];

  const maxRadiusM =
    options.maxRadiusM !== undefined
      ? options.maxRadiusM
      : STATION_HOSTING_LIMITS.defaultQueryRadiusM;
  if (!Number.isFinite(maxRadiusM) || maxRadiusM <= 0) return [];

  const rawMaxRoots =
    options.maxRoots !== undefined
      ? Math.floor(options.maxRoots)
      : STATION_HOSTING_LIMITS.defaultMaxRootsPerQuery;
  const maxRoots = Math.max(
    1,
    Math.min(STATION_HOSTING_LIMITS.maxAllowedRootsPerQuery, rawMaxRoots),
  );

  const useZ = actorZ !== undefined && Number.isFinite(actorZ);
  const maxDistSq = (maxRadiusM + 1e-6) * (maxRadiusM + 1e-6);

  const candidates: { root: T; distSq: number }[] = [];
  for (const root of roots) {
    if (
      !Number.isFinite(root.accessX) ||
      !Number.isFinite(root.accessY) ||
      !Number.isFinite(root.accessZ)
    ) {
      continue;
    }
    const dx = root.accessX - actorX;
    const dy = root.accessY - actorY;
    const dz = useZ ? root.accessZ - actorZ! : 0;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq <= maxDistSq) {
      candidates.push({ root, distSq });
    }
  }

  candidates.sort(
    (a, b) =>
      a.distSq - b.distSq ||
      (a.root.containerId < b.root.containerId
        ? -1
        : a.root.containerId > b.root.containerId
          ? 1
          : 0),
  );

  return candidates.slice(0, maxRoots).map((entry) => entry.root);
}
