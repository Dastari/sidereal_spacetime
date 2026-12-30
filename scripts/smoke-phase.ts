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

/** The own ship has power, of the version the player reads. Its row changes only with its figures. */
function ownShipIsPowered(conn: DbConnection): boolean {
  const shipId = [...conn.db.ownCharacters.iter()][0]?.shipId;
  if (!shipId) return false;
  const row = conn.db.ownShipPower.shipId.find(shipId),
    expected = expectedShipInstanceRevision(conn, shipId);
  return (
    !!row?.corePowered &&
    (expected === undefined ||
      row.instanceRevision === undefined ||
      row.instanceRevision === expected)
  );
}
const waitForShipPower = (
  conn: DbConnection,
  phase: string,
  timeoutMs: number,
  extra?: SmokePhaseDiagnostics,
) =>
  waitForTableCondition(
    [conn.db.ownShipPower as unknown as SubscribableTable],
    () => ownShipIsPowered(conn),
    () =>
      new Error(
        `[smoke phase=${phase}:wait-power] Timeout waiting for a powered ship ${JSON.stringify(smokePilotDiagnostics(conn, extra))}`,
      ),
    timeoutMs,
  );
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
 * Call a computer-gated ship command (such as station berth request or departure)
 * once the ship reports powered state, retrying strictly on transient server-behind
 * refusals (`STALE_SHIP_POWER_MESSAGE` / `LATE_COMMAND_MESSAGE`).
 *
 * Preserves all server authority and offline-computer checks: genuine refusals
 * such as `"Docking requires a working ship computer"`, `"Departure requires a
 * working ship computer"`, `"Take the pilot seat first"`, or hangar/berth rules
 * are never retried and immediately rethrow with phase + pilot diagnostics.
 */
export async function callOnFreshShipPower<T>(input: {
  readonly phase: string;
  readonly conn: DbConnection;
  readonly call: () => Promise<T>;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
  readonly extraDiagnostics?: SmokePhaseDiagnostics;
}): Promise<T> {
  const maxAttempts = Math.max(1, input.maxAttempts ?? 8);
  const timeoutMs = input.timeoutMs ?? 20_000;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await waitForShipPower(
      input.conn,
      input.phase,
      timeoutMs,
      input.extraDiagnostics,
    );
    try {
      return await runSmokePhase(input.phase, input.call, () =>
        smokePilotDiagnostics(input.conn, {
          ...input.extraDiagnostics,
          attempt,
        }),
      );
    } catch (error) {
      if (!isStaleShipPowerError(error) || attempt + 1 >= maxAttempts) {
        throw error;
      }
      console.warn(
        `[smoke phase=${input.phase}] transient stale-power rejection under load (attempt ${attempt + 1}/${maxAttempts}); trying again`,
      );
      await pause(STALE_POWER_PAUSE_MS);
    }
  }
  throw new Error(`[smoke phase=${input.phase}] Exhausted fresh-power retries`);
}

/**
 * Hold a walking intent like the game client (repeating every 100 ms because the
 * server expires walk intent after 300 ms) until `done()` is true, waking on
 * `ownCharacters` table updates and attaching position/sprint/pilot diagnostics on
 * timeout.
 */
export async function holdWalkUntil(input: {
  readonly conn: DbConnection;
  readonly nextSequence: (conn: DbConnection) => bigint;
  readonly walk: {
    readonly dx: number;
    readonly dy: number;
    readonly sprint: boolean;
  };
  readonly done: () => boolean;
  readonly message: string;
  readonly timeoutMs?: number;
  readonly heartbeatMs?: number;
  readonly pollMs?: number;
}): Promise<void> {
  const timeoutMs = input.timeoutMs ?? 7000;
  const heartbeatMs = input.heartbeatMs ?? 100;
  const pollMs = input.pollMs ?? 20;
  const ownActor = () => [...input.conn.db.ownCharacters.iter()][0];
  const initial = ownActor();
  const initialPos = initial ? [initial.localX, initial.localY] : null;
  let attempts = 0;
  let everSprinted = Boolean(initial?.sprinting);
  let maxX = initial?.localX ?? null;
  let minY = initial?.localY ?? null;
  const observe = () => {
    const a = ownActor();
    if (!a) return;
    if (a.sprinting) everSprinted = true;
    if (maxX === null || a.localX > maxX) maxX = a.localX;
    if (minY === null || a.localY < minY) minY = a.localY;
  };
  const waitHeartbeat = (ms: number) =>
    new Promise<boolean>((resolve) => {
      observe();
      if (input.done()) {
        resolve(true);
        return;
      }
      const chars = input.conn.db.ownCharacters as unknown as
        SubscribableTable | undefined;
      let settled = false;
      const finish = (matched: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(poll);
        chars?.removeOnInsert?.(check);
        chars?.removeOnUpdate?.(check);
        resolve(matched);
      };
      const check = () => {
        observe();
        if (input.done()) finish(true);
      };
      const timer = setTimeout(() => finish(false), ms);
      const poll = setInterval(check, pollMs);
      chars?.onInsert?.(check);
      chars?.onUpdate?.(check);
      check();
    });

  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    attempts++;
    await input.conn.reducers.setIntent({
      sequence: input.nextSequence(input.conn),
      throttle: 0,
      turn: 0,
      ...input.walk,
    });
    const remaining = end - Date.now();
    if (remaining <= 0) break;
    if (await waitHeartbeat(Math.min(heartbeatMs, remaining))) return;
  }
  observe();
  if (input.done()) return;
  const last = ownActor();
  throw new Error(
    `Timeout: ${input.message} ${JSON.stringify(
      smokePilotDiagnostics(input.conn, {
        walk: input.walk,
        attempts,
        initialPos,
        lastPos: last ? [last.localX, last.localY] : null,
        sprinting: last?.sprinting ?? null,
        everSprinted,
        maxX,
        minY,
      }),
    )}`,
  );
}
/**
 * Take a native authored pilot seat once the ship is admitted, compiled and powered.
 *
 * Preserves all server power and station authority checks:
 * - Uses a fresh `operationId` on every attempt.
 * - Strictly bounds retries (default `maxAttempts = 8`) ONLY when the server
 *   rejects with the exact transient `STALE_SHIP_POWER_MESSAGE`, after a short pause:
 *   nobody is sent the tick of every solve (#512, #616).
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
    await waitForShipPower(
      input.conn,
      input.phase,
      timeoutMs,
      input.extraDiagnostics,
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
      await pause(STALE_POWER_PAUSE_MS);
    }
  }
}

/**
 * Send a seated piloting `setIntent` to a powered ship, `paceMs` after the call.
 *
 * Preserves all server authority checks: never retries `"Occupy the control station to pilot"`,
 * unpowered/unleased/invalid rejections, or non-stale failures. Besides stale power it only
 * repeats the exact `LATE_COMMAND_MESSAGE`, each after a short pause and at most
 * `maxStalePowerResyncs` times.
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
  readonly paceMs?: number;
  readonly maxStalePowerResyncs?: number;
  readonly extraDiagnostics?: SmokePhaseDiagnostics;
}): Promise<void> {
  const maxResyncs = input.maxStalePowerResyncs ?? 5;
  if (input.paceMs) await pause(input.paceMs);
  for (let attempt = 0; attempt <= maxResyncs; attempt++) {
    await waitForShipPower(
      input.conn,
      input.phase,
      7000,
      input.extraDiagnostics,
    );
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
        `[smoke phase=${input.phase}] transient stale-power rejection under load (attempt ${attempt + 1}/${maxResyncs}); trying again`,
      );
      await pause(STALE_POWER_PAUSE_MS);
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
