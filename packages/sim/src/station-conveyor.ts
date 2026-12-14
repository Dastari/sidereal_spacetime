/**
 * Pure deterministic 1D station freight conveyor simulation rules (#247).
 *
 * Models 1 or 2 parallel independent straight belt lanes composed of connected 4 m segments
 * (`lengthM = 4 * (freightBays - 1)`, 12–32 m), feeding parcels along +X from 0 to `lengthM`.
 * Shared between Studio local previews and future authoritative server reducers; never writes
 * rendering or database state directly.
 */

export const CONVEYOR_SEGMENT_LENGTH_M = 4;
export const CONVEYOR_MIN_FREIGHT_BAYS = 4;
export const CONVEYOR_MAX_FREIGHT_BAYS = 9;
export const CONVEYOR_PARCEL_LENGTH_M = 1;
export const CONVEYOR_PARCEL_HALF_LENGTH_M = CONVEYOR_PARCEL_LENGTH_M / 2;
export const CONVEYOR_PARCEL_GAP_M = 0.5;
export const CONVEYOR_MIN_SPACING_M =
  CONVEYOR_PARCEL_LENGTH_M + CONVEYOR_PARCEL_GAP_M;
export const CONVEYOR_DEFAULT_SPEED_MPS = 1.2;
export const CONVEYOR_DEFAULT_MAX_QUEUE = 16;
export const CONVEYOR_MAX_LANES = 2;

const EPSILON_M = 1e-9;

export type ConveyorLaneStatus =
  | "running"
  | "idle"
  | "unpowered"
  | "obstructed"
  | "blocked-downstream"
  | "damaged";

export type ConveyorIndicator = "green" | "amber" | "red" | "off";

export interface ConveyorParcel {
  readonly id: string;
  readonly centerM: number;
  readonly definitionId?: string;
  readonly moving: boolean;
}

export interface ConveyorQueuedParcel {
  readonly id: string;
  readonly definitionId?: string;
}

export interface ConveyorSegmentInput {
  readonly powered: boolean;
  readonly obstructed?: boolean;
  readonly damaged?: boolean;
}

export interface ConveyorLaneConfig {
  readonly laneId: string;
  readonly freightBays: number;
  readonly speedMps?: number;
  readonly maxQueue?: number;
  readonly autoUnload?: boolean;
}

export interface ConveyorLaneState {
  readonly laneId: string;
  readonly freightBays: number;
  readonly segmentCount: number;
  readonly lengthM: number;
  readonly speedMps: number;
  readonly maxQueue: number;
  readonly autoUnload: boolean;
  /** Parcels on the belt sorted descending by `centerM` (lead parcel first). */
  readonly parcels: readonly ConveyorParcel[];
  /** Ordered FIFO queue of parcels waiting to enter at `centerM = 0.5 m`. */
  readonly inputQueue: readonly ConveyorQueuedParcel[];
  /** Monotonic accumulated belt travel in metres for lockstep roller/belt animation. */
  readonly beltPhaseM: number;
  readonly status: ConveyorLaneStatus;
  readonly indicator: ConveyorIndicator;
  readonly segmentStatuses: readonly ConveyorLaneStatus[];
}

export interface ConveyorStepControl {
  readonly powered: boolean;
  readonly enabled?: boolean;
  readonly obstructed?: boolean;
  readonly obstructionM?: number | null;
  readonly downstreamFull?: boolean;
  readonly segments?: readonly ConveyorSegmentInput[];
}

export interface ConveyorEvent {
  readonly kind: "entered" | "unloaded" | "status-changed" | "segment-fault";
  readonly laneId: string;
  readonly parcelId?: string;
  readonly segmentIndex?: number;
  readonly status?: ConveyorLaneStatus;
}

export interface ConveyorStepResult {
  readonly state: ConveyorLaneState;
  readonly entered: readonly ConveyorParcel[];
  readonly unloaded: readonly ConveyorParcel[];
  readonly events: readonly ConveyorEvent[];
  readonly effectiveSpeedMps: number;
}

export type ConveyorEnqueueResult =
  | { readonly ok: true; readonly state: ConveyorLaneState }
  | {
      readonly ok: false;
      readonly code: "duplicate-id" | "queue-full" | "invalid-id";
      readonly message: string;
    };

export interface ConveyorSystemStepResult {
  readonly lanes: readonly ConveyorLaneState[];
  readonly resultsByLaneId: Readonly<Record<string, ConveyorStepResult>>;
  readonly entered: readonly ConveyorParcel[];
  readonly unloaded: readonly ConveyorParcel[];
  readonly events: readonly ConveyorEvent[];
}

function validId(value: unknown): value is string {
  return (
    typeof value === "string" && value.trim().length > 0 && value.length <= 128
  );
}

/** Straight lane length in metres: `4 * (freightBays - 1)` for 4..9 bays (12–32 m). */
export function conveyorLaneLengthM(freightBays: number): number {
  if (
    !Number.isInteger(freightBays) ||
    freightBays < CONVEYOR_MIN_FREIGHT_BAYS ||
    freightBays > CONVEYOR_MAX_FREIGHT_BAYS
  ) {
    throw new Error(
      `freightBays must be an integer in [${CONVEYOR_MIN_FREIGHT_BAYS}, ${CONVEYOR_MAX_FREIGHT_BAYS}]`,
    );
  }
  return CONVEYOR_SEGMENT_LENGTH_M * (freightBays - 1);
}

export function indicatorForConveyorStatus(
  status: ConveyorLaneStatus,
): ConveyorIndicator {
  switch (status) {
    case "running":
      return "green";
    case "idle":
    case "blocked-downstream":
      return "amber";
    case "obstructed":
    case "damaged":
      return "red";
    case "unpowered":
      return "off";
  }
}

export function createConveyorLane(
  config: ConveyorLaneConfig,
): ConveyorLaneState {
  if (!validId(config.laneId)) {
    throw new Error(
      "Conveyor laneId must be a non-empty string (<= 128 chars)",
    );
  }
  const lengthM = conveyorLaneLengthM(config.freightBays);
  const segmentCount = config.freightBays - 1;
  const speedMps = config.speedMps ?? CONVEYOR_DEFAULT_SPEED_MPS;
  if (!Number.isFinite(speedMps) || speedMps <= 0 || speedMps > 20) {
    throw new Error("Conveyor speedMps must be finite and in (0, 20]");
  }
  const maxQueue = config.maxQueue ?? CONVEYOR_DEFAULT_MAX_QUEUE;
  if (!Number.isInteger(maxQueue) || maxQueue < 1 || maxQueue > 128) {
    throw new Error("Conveyor maxQueue must be an integer in [1, 128]");
  }
  const autoUnload = config.autoUnload ?? true;
  const status: ConveyorLaneStatus = "idle";
  return {
    laneId: config.laneId,
    freightBays: config.freightBays,
    segmentCount,
    lengthM,
    speedMps,
    maxQueue,
    autoUnload,
    parcels: [],
    inputQueue: [],
    beltPhaseM: 0,
    status,
    indicator: indicatorForConveyorStatus(status),
    segmentStatuses: Array.from({ length: segmentCount }, () => status),
  };
}

export function enqueueConveyorParcel(
  state: ConveyorLaneState,
  parcel: ConveyorQueuedParcel,
): ConveyorEnqueueResult {
  if (!validId(parcel.id)) {
    return {
      ok: false,
      code: "invalid-id",
      message: "Parcel id must be a non-empty string (<= 128 chars)",
    };
  }
  if (
    state.parcels.some((p) => p.id === parcel.id) ||
    state.inputQueue.some((p) => p.id === parcel.id)
  ) {
    return {
      ok: false,
      code: "duplicate-id",
      message: `Parcel ${parcel.id} is already queued or on lane ${state.laneId}`,
    };
  }
  if (state.inputQueue.length >= state.maxQueue) {
    return {
      ok: false,
      code: "queue-full",
      message: `Input queue for lane ${state.laneId} is full (${state.maxQueue})`,
    };
  }
  const queued: ConveyorQueuedParcel =
    parcel.definitionId !== undefined
      ? { id: parcel.id, definitionId: parcel.definitionId }
      : { id: parcel.id };
  return {
    ok: true,
    state: {
      ...state,
      inputQueue: [...state.inputQueue, queued],
    },
  };
}

function segmentIndexAt(centerM: number, segmentCount: number): number {
  const raw = Math.floor(centerM / CONVEYOR_SEGMENT_LENGTH_M);
  return Math.max(0, Math.min(segmentCount - 1, raw));
}

function resolveSegmentConditions(
  segmentCount: number,
  lengthM: number,
  control: ConveyorStepControl,
): {
  readonly enabled: boolean;
  readonly obstructionM: number | null;
  readonly segments: readonly {
    readonly powered: boolean;
    readonly obstructed: boolean;
    readonly pointObstructed: boolean;
    readonly damaged: boolean;
    readonly runnable: boolean;
  }[];
} {
  const enabled = control.enabled ?? true;
  const rawObstruction = control.obstructionM;
  const obstructionM =
    rawObstruction !== null &&
    rawObstruction !== undefined &&
    Number.isFinite(rawObstruction) &&
    rawObstruction >= 0 &&
    rawObstruction <= lengthM
      ? rawObstruction
      : null;

  const segments = Array.from({ length: segmentCount }, (_, s) => {
    const startM = s * CONVEYOR_SEGMENT_LENGTH_M;
    const endM = (s + 1) * CONVEYOR_SEGMENT_LENGTH_M;
    const override = control.segments?.[s];
    const damaged = Boolean(override?.damaged);
    const powered = control.powered && (override ? override.powered : true);
    const pointObstructed =
      obstructionM !== null &&
      obstructionM >= startM &&
      (s === segmentCount - 1 ? obstructionM <= endM : obstructionM < endM);
    const obstructed =
      Boolean(control.obstructed) || Boolean(override?.obstructed);
    const runnable = enabled && powered && !damaged && !obstructed;
    return { powered, obstructed, pointObstructed, damaged, runnable };
  });

  return { enabled, obstructionM, segments };
}

function firstHaltedSegmentAhead(
  fromSegment: number,
  segments: readonly { readonly runnable: boolean }[],
): number {
  for (let s = fromSegment + 1; s < segments.length; s++) {
    if (!segments[s].runnable) return s;
  }
  return -1;
}

export function stepConveyorLane(
  state: ConveyorLaneState,
  control: ConveyorStepControl,
  dtS: number,
): ConveyorStepResult {
  const safeDt = Number.isFinite(dtS) && dtS > 0 ? dtS : 0;
  const { enabled, obstructionM, segments } = resolveSegmentConditions(
    state.segmentCount,
    state.lengthM,
    control,
  );
  const entryCenterM = CONVEYOR_PARCEL_HALF_LENGTH_M;
  const unloadCenterM = state.lengthM - CONVEYOR_PARCEL_HALF_LENGTH_M;
  const maxAdvanceM = state.speedMps * safeDt;
  const downstreamFull = Boolean(control.downstreamFull);

  // Process parcels strictly front-to-back (descending centerM) so blocked parcels
  // queue upstream parcels cleanly with exact 0.5 m gaps and zero teleporting.
  const sorted = [...state.parcels].sort((a, b) => b.centerM - a.centerM);
  const nextParcels: ConveyorParcel[] = [];
  const unloaded: ConveyorParcel[] = [];
  const entered: ConveyorParcel[] = [];
  const events: ConveyorEvent[] = [];

  let aheadBoundM = Number.POSITIVE_INFINITY;

  for (let i = 0; i < sorted.length; i++) {
    const parcel = sorted[i];
    const currentSeg = segmentIndexAt(parcel.centerM, state.segmentCount);
    const currentCond = segments[currentSeg];

    let maxAllowedM = unloadCenterM;

    if (!currentCond.runnable || safeDt === 0) {
      maxAllowedM = parcel.centerM;
    } else {
      const haltedAhead = firstHaltedSegmentAhead(currentSeg, segments);
      if (haltedAhead >= 0) {
        const boundaryStopM =
          haltedAhead * CONVEYOR_SEGMENT_LENGTH_M -
          CONVEYOR_PARCEL_HALF_LENGTH_M;
        maxAllowedM = Math.min(
          maxAllowedM,
          Math.max(parcel.centerM, boundaryStopM),
        );
      }
      if (obstructionM !== null && parcel.centerM <= obstructionM + EPSILON_M) {
        const obsStopM = obstructionM - CONVEYOR_PARCEL_HALF_LENGTH_M;
        maxAllowedM = Math.min(maxAllowedM, Math.max(parcel.centerM, obsStopM));
      }
    }

    if (Number.isFinite(aheadBoundM)) {
      maxAllowedM = Math.min(
        maxAllowedM,
        Math.max(parcel.centerM, aheadBoundM),
      );
    }

    const desiredM = currentCond.runnable
      ? parcel.centerM + maxAdvanceM
      : parcel.centerM;
    const clampedM = Math.max(parcel.centerM, Math.min(desiredM, maxAllowedM));
    const moving = clampedM > parcel.centerM + EPSILON_M;

    const exitCond = segments[state.segmentCount - 1];
    const exitObstructedByPoint =
      obstructionM !== null && obstructionM >= parcel.centerM - EPSILON_M;
    const canAutoUnload =
      i === 0 &&
      state.autoUnload &&
      !downstreamFull &&
      safeDt > 0 &&
      exitCond.runnable &&
      !exitObstructedByPoint &&
      clampedM >= unloadCenterM - EPSILON_M;

    if (canAutoUnload) {
      const unloadedParcel: ConveyorParcel = {
        ...parcel,
        centerM: unloadCenterM,
        moving: true,
      };
      unloaded.push(unloadedParcel);
      events.push({
        kind: "unloaded",
        laneId: state.laneId,
        parcelId: parcel.id,
        segmentIndex: state.segmentCount - 1,
      });
      // Keep upstream parcels from teleporting into the vacated exit space on the same tick.
      aheadBoundM = unloadCenterM - CONVEYOR_MIN_SPACING_M;
      continue;
    }

    const updatedParcel: ConveyorParcel = {
      ...parcel,
      centerM: clampedM,
      moving,
    };
    nextParcels.push(updatedParcel);
    aheadBoundM = clampedM - CONVEYOR_MIN_SPACING_M;
  }

  // Feed at most one queued parcel per tick from the FIFO input queue at centerM = 0.5 m.
  let nextQueue = state.inputQueue;
  const entryCond = segments[0];
  const entryPointClear =
    obstructionM === null ||
    obstructionM > CONVEYOR_PARCEL_LENGTH_M + EPSILON_M;
  const trailing = nextParcels[nextParcels.length - 1];
  const entrySpaceClear =
    !trailing ||
    trailing.centerM >= entryCenterM + CONVEYOR_MIN_SPACING_M - EPSILON_M;

  if (
    safeDt > 0 &&
    nextQueue.length > 0 &&
    entryCond.runnable &&
    entryPointClear &&
    entrySpaceClear
  ) {
    const [head, ...rest] = nextQueue;
    if (!nextParcels.some((p) => p.id === head.id)) {
      const spawned: ConveyorParcel = {
        id: head.id,
        ...(head.definitionId !== undefined
          ? { definitionId: head.definitionId }
          : {}),
        centerM: entryCenterM,
        moving: true,
      };
      nextParcels.push(spawned);
      entered.push(spawned);
      nextQueue = rest;
      events.push({
        kind: "entered",
        laneId: state.laneId,
        parcelId: head.id,
        segmentIndex: 0,
      });
    }
  }

  const lead = nextParcels[0];
  const leadAtExit =
    lead !== undefined && lead.centerM >= unloadCenterM - EPSILON_M;
  const blockedDownstream = downstreamFull && leadAtExit;
  const anyMoved =
    nextParcels.some((p) => p.moving) ||
    entered.length > 0 ||
    unloaded.length > 0;

  const segmentStatuses: ConveyorLaneStatus[] = segments.map((seg, idx) => {
    if (seg.damaged) return "damaged";
    if (!seg.powered) return "unpowered";
    if (seg.obstructed || seg.pointObstructed) return "obstructed";
    if (!enabled) return "idle";
    if (idx === state.segmentCount - 1 && blockedDownstream) {
      return "blocked-downstream";
    }
    return "running";
  });

  let laneStatus: ConveyorLaneStatus;
  if (segments.some((s) => s.damaged)) {
    laneStatus = "damaged";
  } else if (!control.powered || segments.every((s) => !s.powered)) {
    laneStatus = "unpowered";
  } else if (
    Boolean(control.obstructed) ||
    obstructionM !== null ||
    segments.some((s) => s.obstructed)
  ) {
    laneStatus = "obstructed";
  } else if (!enabled) {
    laneStatus = "idle";
  } else if (blockedDownstream) {
    laneStatus = "blocked-downstream";
  } else if (segments.some((s) => !s.powered)) {
    laneStatus = "unpowered";
  } else {
    laneStatus = "running";
  }

  for (let s = 0; s < segmentStatuses.length; s++) {
    const prevSeg = state.segmentStatuses[s];
    const nextSeg = segmentStatuses[s];
    if (
      nextSeg !== prevSeg &&
      (nextSeg === "damaged" ||
        nextSeg === "obstructed" ||
        nextSeg === "unpowered")
    ) {
      events.push({
        kind: "segment-fault",
        laneId: state.laneId,
        segmentIndex: s,
        status: nextSeg,
      });
    }
  }

  if (laneStatus !== state.status) {
    events.push({
      kind: "status-changed",
      laneId: state.laneId,
      status: laneStatus,
    });
  }

  const anyRunnable = segments.some((s) => s.runnable);
  const beltRunning =
    safeDt > 0 && anyRunnable && (laneStatus === "running" || anyMoved);
  const effectiveSpeedMps = beltRunning ? state.speedMps : 0;
  const beltPhaseM = beltRunning
    ? state.beltPhaseM + state.speedMps * safeDt
    : state.beltPhaseM;

  const indicator: ConveyorIndicator =
    laneStatus === "unpowered" && control.powered
      ? "amber"
      : indicatorForConveyorStatus(laneStatus);

  const nextState: ConveyorLaneState = {
    ...state,
    parcels: nextParcels,
    inputQueue: nextQueue,
    beltPhaseM,
    status: laneStatus,
    indicator,
    segmentStatuses,
  };

  return {
    state: nextState,
    entered,
    unloaded,
    events,
    effectiveSpeedMps,
  };
}

/** Explicit unload for manual pull when `autoUnload === false` and lead parcel is at exit. */
export function unloadLeadConveyorParcel(state: ConveyorLaneState): {
  readonly state: ConveyorLaneState;
  readonly parcel: ConveyorParcel | null;
} {
  const unloadCenterM = state.lengthM - CONVEYOR_PARCEL_HALF_LENGTH_M;
  const lead = state.parcels[0];
  if (!lead || lead.centerM < unloadCenterM - EPSILON_M) {
    return { state, parcel: null };
  }
  return {
    state: {
      ...state,
      parcels: state.parcels.slice(1),
    },
    parcel: lead,
  };
}

/** Remove a specific parcel by stable UUID from the belt (e.g. player pickup). */
export function removeConveyorParcel(
  state: ConveyorLaneState,
  parcelId: string,
): {
  readonly state: ConveyorLaneState;
  readonly parcel: ConveyorParcel | null;
} {
  const index = state.parcels.findIndex((p) => p.id === parcelId);
  if (index < 0) return { state, parcel: null };
  const parcel = state.parcels[index];
  return {
    state: {
      ...state,
      parcels: [
        ...state.parcels.slice(0, index),
        ...state.parcels.slice(index + 1),
      ],
    },
    parcel,
  };
}

/** Create 1 or 2 parallel independent straight conveyor lanes. */
export function createConveyorSystem(
  configs: readonly ConveyorLaneConfig[],
): readonly ConveyorLaneState[] {
  if (configs.length < 1 || configs.length > CONVEYOR_MAX_LANES) {
    throw new Error(
      `Conveyor system supports 1..${CONVEYOR_MAX_LANES} parallel lanes`,
    );
  }
  const seen = new Set<string>();
  return configs.map((config) => {
    const lane = createConveyorLane(config);
    if (seen.has(lane.laneId)) {
      throw new Error(`Duplicate conveyor laneId: ${lane.laneId}`);
    }
    seen.add(lane.laneId);
    return lane;
  });
}

/** Step 1 or 2 parallel independent conveyor lanes deterministically. */
export function stepConveyorSystem(
  lanes: readonly ConveyorLaneState[],
  controlsByLaneId: Readonly<Record<string, ConveyorStepControl>>,
  dtS: number,
): ConveyorSystemStepResult {
  const nextLanes: ConveyorLaneState[] = [];
  const resultsByLaneId: Record<string, ConveyorStepResult> = {};
  const entered: ConveyorParcel[] = [];
  const unloaded: ConveyorParcel[] = [];
  const events: ConveyorEvent[] = [];

  for (const lane of lanes) {
    const control = controlsByLaneId[lane.laneId] ?? { powered: false };
    const result = stepConveyorLane(lane, control, dtS);
    nextLanes.push(result.state);
    resultsByLaneId[lane.laneId] = result;
    entered.push(...result.entered);
    unloaded.push(...result.unloaded);
    events.push(...result.events);
  }

  return {
    lanes: nextLanes,
    resultsByLaneId,
    entered,
    unloaded,
    events,
  };
}
