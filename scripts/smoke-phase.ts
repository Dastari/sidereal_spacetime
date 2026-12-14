import type { DbConnection } from "../packages/net/src/generated";

export const STALE_SHIP_POWER_MESSAGE =
  "Ship power state is stale; wait for the next server power tick";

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

/**
 * Event-driven wait for a freshly solved `ownShipPower` tick (`corePowered === true`)
 * advancing at least `minTickDelta` ticks past the current observed tick.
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
    readonly timeoutMs?: number;
  },
): Promise<bigint> {
  const minTickDelta = options.minTickDelta ?? 1n;
  const timeoutMs = options.timeoutMs ?? 7000;
  const currentPower = () => {
    const shipId = [...conn.db.ownCharacters.iter()][0]?.shipId;
    return shipId ? conn.db.ownShipPower.shipId.find(shipId) : undefined;
  };
  const initialTick = currentPower()?.tick ?? 0n;
  const targetTick = initialTick + minTickDelta;
  const ready = () => {
    const row = currentPower();
    return row?.corePowered && row.tick >= targetTick ? row.tick : undefined;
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
  return message.includes(STALE_SHIP_POWER_MESSAGE);
}

/**
 * Send a seated piloting `setIntent` paced to a fresh server `ownShipPower` tick.
 *
 * Preserves all server authority checks: never retries `"Occupy the control station to pilot"`,
 * unpowered/unleased/invalid rejections, or non-stale failures. Only re-syncs to the next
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
  for (let attempt = 0; attempt <= maxResyncs; attempt++) {
    await waitForFreshShipPowerTick(input.conn, {
      phase: `${input.phase}:wait-power`,
      minTickDelta: tickDelta,
    });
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
