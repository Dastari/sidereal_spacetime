import type { DbConnection } from "../packages/net/src/generated";

export const STALE_SHIP_POWER_MESSAGE =
  "Ship power state is stale; wait for the next server power tick";
/** The command waited in the server's queue until its input had expired (#230). */
export const LATE_COMMAND_MESSAGE =
  "Steering command arrived too late; send the current controls again";

export interface SmokePhaseDiagnostics {
  readonly [key: string]: unknown;
}

/**
 * Snapshot read-only pilot/power/flight state from a smoke client's subscribed
 * tables so any reducer rejection carries actionable phase attribution even
 * when the SDK rejects from an async WebSocket callback frame.
 */
export function smokePilotDiagnostics(
  conn: DbConnection,
  extra?: SmokePhaseDiagnostics,
): SmokePhaseDiagnostics {
  const actor = [...conn.db.ownCharacters.iter()][0];
  const shipId = actor?.shipId;
  const flight = shipId
    ? [...conn.db.ownAuthoredFlights.iter()].find((f) => f.shipId === shipId)
    : undefined;
  const power = shipId ? conn.db.ownShipPower.shipId.find(shipId) : undefined;
  const physics = shipId
    ? conn.db.ownAuthoredFlightPhysics.shipId.find(shipId)
    : undefined;
  const accessTable = (
    conn.db as unknown as {
      ownGameShipAccess?: {
        shipId?: {
          find?: (id: string) => { revision?: bigint } | undefined;
        };
      };
    }
  ).ownGameShipAccess;
  const access = shipId ? accessTable?.shipId?.find?.(shipId) : undefined;
  return {
    characterId: actor?.id ?? null,
    shipId: shipId ?? null,
    seatState: flight?.seatState ?? null,
    flightActive: flight?.active ?? null,
    flightAdmitted: flight?.flightAdmitted ?? null,
    stationRevision:
      flight?.stationRevision !== undefined
        ? flight.stationRevision.toString()
        : null,
    powerTick: power?.tick !== undefined ? power.tick.toString() : null,
    powerInstanceRevision:
      power?.instanceRevision !== undefined
        ? power.instanceRevision.toString()
        : null,
    accessInstanceRevision:
      access?.revision !== undefined ? access.revision.toString() : null,
    corePowered: power?.corePowered ?? null,
    physicsStatus: physics?.status ?? null,
    ...extra,
  };
}

/**
 * Run a named smoke phase and attach phase + diagnostic context to any thrown
 * error (preserving the original error as `cause`) so WebSocket-originated
 * `SenderError` rejections always identify the sending phase.
 */
export async function runSmokePhase<T>(
  phase: string,
  fn: () => Promise<T>,
  diagnostics?: () => SmokePhaseDiagnostics,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const baseMessage =
      error instanceof Error ? error.message : String(error ?? "Unknown error");
    if (baseMessage.includes("[smoke phase=")) throw error;
    let detail = "";
    if (diagnostics) {
      try {
        detail = ` ${JSON.stringify(diagnostics())}`;
      } catch {
        detail = "";
      }
    }
    const wrapped = new Error(
      `[smoke phase=${phase}] ${baseMessage}${detail}`,
      {
        cause: error,
      },
    );
    if (error instanceof Error && error.name) wrapped.name = error.name;
    throw wrapped;
  }
}

interface SubscribableTable {
  onInsert?: (cb: (...args: unknown[]) => void) => void;
  removeOnInsert?: (cb: (...args: unknown[]) => void) => void;
  onUpdate?: (cb: (...args: unknown[]) => void) => void;
  removeOnUpdate?: (cb: (...args: unknown[]) => void) => void;
}

function waitForTableCondition(
  tables: readonly (SubscribableTable | undefined)[],
  ready: () => boolean,
  onTimeout: () => Error,
  timeoutMs: number,
): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onChange = () => {
      if (ready()) finish(resolve);
    };
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(fallback);
      for (const table of tables) {
        table?.removeOnInsert?.(onChange);
        table?.removeOnUpdate?.(onChange);
      }
    };
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      cb();
    };
    const timer = setTimeout(
      () => finish(() => reject(onTimeout())),
      timeoutMs,
    );
    const fallback = setInterval(onChange, 25);
    for (const table of tables) {
      table?.onInsert?.(onChange);
      table?.onUpdate?.(onChange);
    }
    onChange();
  });
}

function expectedShipInstanceRevision(
  conn: DbConnection,
  shipId: string,
): bigint | undefined {
  const accessTable = (
    conn.db as unknown as {
      ownGameShipAccess?: {
        shipId?: {
          find?: (id: string) => { revision?: bigint } | undefined;
        };
      };
    }
  ).ownGameShipAccess;
  return accessTable?.shipId?.find?.(shipId)?.revision;
}

/**
 * Event-driven wait for a freshly solved `ownShipPower` tick (`corePowered === true`,
 * matching `instanceRevision` when subscribed) advancing past the current cached tick
 * (at least `minTickDelta` ticks, and at least `minTick` when supplied).
 *
 * Only for a seated pilot: nobody else sees the tick of every solve (#512).
 *
 * Subscribes to `ownShipPower.onInsert`/`onUpdate` so the caller wakes immediately
 * on the WebSocket delivery of `step_world`'s power solve instead of burning part
 * of the server's 100 ms freshness gate in a blind `setTimeout` sleep.
 */
export async function waitForFreshShipPowerTick(
  conn: DbConnection,
  options: {
    readonly phase: string;
    readonly minTickDelta?: bigint;
    readonly minTick?: bigint;
    readonly timeoutMs?: number;
  },
): Promise<bigint> {
  const minTickDelta = options.minTickDelta ?? 1n;
  const timeoutMs = options.timeoutMs ?? 7000;
  const currentPower = () => {
    const shipId = [...conn.db.ownCharacters.iter()][0]?.shipId;
    if (!shipId) return undefined;
    return {
      shipId,
      row: conn.db.ownShipPower.shipId.find(shipId),
    };
  };
  const initialTick = currentPower()?.row?.tick ?? 0n;
  const deltaTarget = initialTick + minTickDelta;
  const targetTick =
    options.minTick !== undefined && options.minTick > deltaTarget
      ? options.minTick
      : deltaTarget;
  const ready = () => {
    const current = currentPower();
    const row = current?.row;
    if (!current || !row?.corePowered || row.tick < targetTick)
      return undefined;
    const expectedRev = expectedShipInstanceRevision(conn, current.shipId);
    if (
      expectedRev !== undefined &&
      row.instanceRevision !== undefined &&
      row.instanceRevision !== expectedRev
    )
      return undefined;
    return row.tick;
  };
  const immediate = ready();
  if (immediate !== undefined) return immediate;

  const table = conn.db.ownShipPower as unknown as SubscribableTable;
  return new Promise<bigint>((resolve, reject) => {
    let settled = false;
    const onChange = () => {
      const tick = ready();
      if (tick !== undefined) finish(() => resolve(tick));
    };
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(fallback);
      table.removeOnInsert?.(onChange);
      table.removeOnUpdate?.(onChange);
    };
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      cb();
    };
    const timer = setTimeout(() => {
      finish(() =>
        reject(
          new Error(
            `[smoke phase=${options.phase}] Timeout waiting for fresh ship power tick >= ${targetTick.toString()} ${JSON.stringify(smokePilotDiagnostics(conn, { initialTick: initialTick.toString(), targetTick: targetTick.toString() }))}`,
          ),
        ),
      );
    }, timeoutMs);
    const fallback = setInterval(onChange, 25);
    table.onInsert?.(onChange);
    table.onUpdate?.(onChange);
    onChange();
  });
}

export function isStaleShipPowerError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    message.includes(STALE_SHIP_POWER_MESSAGE) ||
    message.includes(LATE_COMMAND_MESSAGE)
  );
}

/** The server is behind for about this long before it solves power again. */
export const STALE_POWER_PAUSE_MS = 100;
/**
 * Take a native authored pilot seat once the ship is admitted, compiled and powered.
 *
 * Preserves all server power and station authority checks:
 * - Uses a fresh `operationId` on every attempt.
 * - Strictly bounds retries (default `maxAttempts = 8`) ONLY when the server
 *   rejects with the exact transient `STALE_SHIP_POWER_MESSAGE`, after a short pause:
 *   somebody who is not seated does not see the tick of the last solve (#512).
 * - Immediately rethrows any non-stale rejection (invalid seat, unauthorized,
 *   unpowered, lease loss, revision conflict, approach distance, etc.).
 */
export async function enterNativePilotSeatFresh(input: {
  readonly phase: string;
  readonly conn: DbConnection;
  readonly walkToApproach?: () => Promise<void>;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
  readonly extraDiagnostics?: SmokePhaseDiagnostics;
}): Promise<void> {
  const maxAttempts = Math.max(1, input.maxAttempts ?? 8);
  const timeoutMs = input.timeoutMs ?? 20_000;
  const currentFlight = () => {
    const shipId = [...input.conn.db.ownCharacters.iter()][0]?.shipId;
    return shipId
      ? [...input.conn.db.ownAuthoredFlights.iter()].find(
          (f) => f.shipId === shipId,
        )
      : undefined;
  };

  if (input.walkToApproach) {
    await runSmokePhase(
      `${input.phase}:walk-approach`,
      input.walkToApproach,
      () => smokePilotDiagnostics(input.conn, input.extraDiagnostics),
    );
  }

  const powered = () => {
    const shipId = currentFlight()?.shipId;
    if (!shipId) return false;
    const row = input.conn.db.ownShipPower.shipId.find(shipId),
      expected = expectedShipInstanceRevision(input.conn, shipId);
    return (
      !!row?.corePowered &&
      (expected === undefined ||
        row.instanceRevision === undefined ||
        row.instanceRevision === expected)
    );
  };
  await waitForTableCondition(
    [
      input.conn.db.ownAuthoredFlights as unknown as SubscribableTable,
      input.conn.db.ownAuthoredFlightPhysics as unknown as SubscribableTable,
    ],
    () => {
      const flight = currentFlight();
      const physics =
        flight &&
        input.conn.db.ownAuthoredFlightPhysics.shipId.find(flight.shipId);
      return (
        !!flight?.active && flight.flightAdmitted && physics?.status === "ready"
      );
    },
    () =>
      new Error(
        `[smoke phase=${input.phase}:wait-flight] Timeout waiting for active flight admission and ready physics ${JSON.stringify(smokePilotDiagnostics(input.conn, input.extraDiagnostics))}`,
      ),
    timeoutMs,
  );

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await waitForTableCondition(
      [input.conn.db.ownShipPower as unknown as SubscribableTable],
      powered,
      () =>
        new Error(
          `[smoke phase=${input.phase}:wait-power] Timeout waiting for a powered ship ${JSON.stringify(smokePilotDiagnostics(input.conn, input.extraDiagnostics))}`,
        ),
      timeoutMs,
    );

    const flight = currentFlight();
    if (!flight?.active || !flight.flightAdmitted) {
      throw new Error(
        `[smoke phase=${input.phase}] Ship lost active flight admission before pilot entry ${JSON.stringify(smokePilotDiagnostics(input.conn, { ...input.extraDiagnostics, attempt }))}`,
      );
    }

    const operationId = crypto.randomUUID();
    try {
      await runSmokePhase(
        input.phase,
        () =>
          input.conn.reducers.enterAuthoredPilot({
            stationId: flight.stationId,
            expectedStationRevision: flight.stationRevision,
            operationId,
          }),
        () =>
          smokePilotDiagnostics(input.conn, {
            ...input.extraDiagnostics,
            attempt,
            operationId,
          }),
      );
      await waitForTableCondition(
        [input.conn.db.ownAuthoredFlights as unknown as SubscribableTable],
        () => currentFlight()?.seatState === "seated",
        () =>
          new Error(
            `[smoke phase=${input.phase}:wait-seated] Timeout waiting for seated pilot state ${JSON.stringify(smokePilotDiagnostics(input.conn, { ...input.extraDiagnostics, attempt, operationId }))}`,
          ),
        timeoutMs,
      );
      return;
    } catch (error) {
      if (!isStaleShipPowerError(error) || attempt + 1 >= maxAttempts) {
        throw error;
      }
      console.warn(
        `[smoke phase=${input.phase}] transient stale-power rejection on enterAuthoredPilot under load (attempt ${attempt + 1}/${maxAttempts}); trying again`,
      );
      await new Promise((resolve) => setTimeout(resolve, STALE_POWER_PAUSE_MS));
    }
  }
}

/**
 * Send a seated piloting `setIntent` paced to a fresh server `ownShipPower` tick.
 *
 * Preserves all server authority checks: never retries `"Occupy the control station to pilot"`,
 * unpowered/unleased/invalid rejections, or non-stale failures. Besides stale power it only
 * repeats the exact `LATE_COMMAND_MESSAGE`. Only re-syncs to the next
 * server `ownShipPower` tick (bounded by `maxStalePowerResyncs`) if host CPU load delays
 * `step_world` past 100 ms in the narrow window between the fresh power tick and reducer commit.
 */
export async function sendSeatedPilotIntent(input: {
  readonly phase: string;
  readonly conn: DbConnection;
  readonly nextSequence: (conn: DbConnection) => bigint;
  readonly throttle: number;
  readonly turn: number;
  readonly dx?: number;
  readonly dy?: number;
  readonly sprint?: boolean;
  readonly minTickDelta?: bigint;
  readonly maxStalePowerResyncs?: number;
  readonly extraDiagnostics?: SmokePhaseDiagnostics;
}): Promise<void> {
  const maxResyncs = input.maxStalePowerResyncs ?? 5;
  let tickDelta = input.minTickDelta ?? 1n;
  let lastAttemptedTick: bigint | undefined;
  for (let attempt = 0; attempt <= maxResyncs; attempt++) {
    const freshTick = await waitForFreshShipPowerTick(input.conn, {
      phase: `${input.phase}:wait-power`,
      minTickDelta: tickDelta,
      minTick:
        lastAttemptedTick !== undefined ? lastAttemptedTick + 1n : undefined,
    });
    lastAttemptedTick = freshTick;
    const seq = input.nextSequence(input.conn);
    try {
      await runSmokePhase(
        input.phase,
        () =>
          input.conn.reducers.setIntent({
            sprint: input.sprint ?? false,
            sequence: seq,
            throttle: input.throttle,
            turn: input.turn,
            dx: input.dx ?? 0,
            dy: input.dy ?? 0,
          }),
        () =>
          smokePilotDiagnostics(input.conn, {
            ...input.extraDiagnostics,
            attempt,
            sequence: seq.toString(),
            throttle: input.throttle,
            turn: input.turn,
          }),
      );
      return;
    } catch (error) {
      if (!isStaleShipPowerError(error) || attempt >= maxResyncs) throw error;
      console.warn(
        `[smoke phase=${input.phase}] transient stale-power rejection under load (attempt ${attempt + 1}/${maxResyncs}); waiting for next server power tick`,
      );
      tickDelta = 1n;
    }
  }
}

/**
 * Aim and fire. The server refuses a shot whose aim is older than 300 ms, which a busy machine can
 * cause between the two calls (#508); only that refusal is retried, with a fresh aim. A refused shot
 * changes nothing, so the same operation id is used again.
 *
 * `next` is a second shot sent right behind the first, without waiting for its answer, so a busy
 * machine cannot let the weapon's cooldown pass in between. Returns why it was refused, if it was.
 */
export async function aimAndFire(
  conn: {
    reducers: {
      setCombatAim(aim: { active: boolean; angle: number }): Promise<unknown>;
      fireWeapon(shot: AimedShot): Promise<unknown>;
    };
  },
  angle: number,
  shot: AimedShot,
  attempts = 8,
  next?: AimedShot,
): Promise<string | undefined> {
  for (let attempt = 1; ; attempt++) {
    await conn.reducers.setCombatAim({ active: true, angle });
    const messageOf = (error: unknown) =>
      error instanceof Error ? error.message : String(error);
    const first = conn.reducers.fireWeapon(shot);
    const second = next
      ? conn.reducers.fireWeapon(next).then(() => undefined, messageOf)
      : undefined;
    try {
      await first;
      return await second;
    } catch (error) {
      const message = messageOf(error);
      await second;
      if (!message.includes("Aim intent expired") || attempt >= attempts)
        throw error;
    }
  }
}
type AimedShot = {
  itemId: string;
  expectedRevision: bigint;
  operationId: string;
};
