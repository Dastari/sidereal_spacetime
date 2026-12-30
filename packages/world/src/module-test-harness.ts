import { ConnectionId, Identity, TimeDuration, Timestamp } from "spacetimedb";
import {
  createModuleTestHarness,
  TestAuth,
  TestClock,
  type ModuleTestHarness,
} from "spacetimedb/server/test-utils";
import type { InferSchema } from "spacetimedb/server";
import * as worldModule from "./index";
import world from "./index";
import { forgetAccess, watchedContext } from "./access-marks";
import { forgetFixedCrateMigration } from "./migrate-fixed-crates";
import { readEconomy } from "./developer-economy";
import { forgetShipPrefabs } from "./ship-logic";
import * as shipPower from "./ship-power";
import { SHIP_OPERATOR } from "./ship-operator";
import {
  FED_BASTION_PIN,
  FED_BASTION_REPAIR_PIN,
  FED_WREN_PIN,
  type PinnedPrefabShip,
} from "./prefab-ship-pins";

export type WorldSchema = InferSchema<typeof world>;
export type WorldHarness = ModuleTestHarness<WorldSchema>;

/** Deterministic base wall-clock time (2026-06-01T00:00:00Z in microseconds). */
export const DEFAULT_TEST_START_MICROS = 1_780_272_000_000_000n;
export const WORLD_TICK_MICROS = 50_000n;
export const DEFAULT_TEST_RNG_SEED = 0x51de_2ea1_0443n;

export interface TestSession {
  readonly subject: string;
  readonly connectionId: ConnectionId;
  readonly auth: TestAuth;
  readonly identity: Identity;
}

export interface WorldTestContext {
  readonly harness: WorldHarness;
  readonly operatorAuth: TestAuth;
  /** Create a deterministic authenticated game session using development JWT claims. */
  connectDevPlayer(subject: string, connectionIndex?: bigint): TestSession;
  /** Create a deterministic authenticated OIDC session (pending until bindGameSession). */
  connectOidcPlayer(
    subject: string,
    connectionIndex?: bigint,
    expiresInSeconds?: number,
    audience?: string,
  ): TestSession;
  /** Run the production scheduled `stepWorld` reducer for `ticks` deterministic 50ms steps. */
  stepWorldTicks(ticks?: number, tickMicros?: bigint): void;
  /**
   * Advance the deterministic clock in 50ms increments and run the production
   * `stepShipPower` subsystem directly inside real WASM transactions. Useful for
   * multi-minute power/shield/manufacturing cycles after verifying `stepWorld`.
   */
  stepShipPowerTicks(ticks: number, tickMicros?: bigint): void;
  /** Advance the deterministic clock without stepping the world. */
  advanceMicros(micros: bigint): void;
  /** Configure starter prefab policy as the deployment operator. */
  configureStarterPrefab(pin?: PinnedPrefabShip, operationId?: string): void;
  /** Disconnect an authenticated session through production `disconnect`. */
  disconnectPlayer(session: TestSession): void;
  /** Reconnect an existing subject on a fresh ConnectionId. */
  reconnectDevPlayer(
    session: TestSession,
    connectionIndex?: bigint,
  ): TestSession;
  /** Onboard a connected player via `enterLab`, returning their character id and ship id. */
  enterPlayer(
    session: TestSession,
    name: string,
  ): { characterId: string; shipId: string };
  /**
   * Upgrade an owned `FED_BASTION_PIN` ship to `FED_BASTION_REPAIR_PIN` using
   * the real operator dry-run + apply upgrade reducers while the owner is offline,
   * then reconnect the owner aboard the upgraded ship.
   */
  upgradeBastionToRepairBay(
    session: TestSession,
    shipId: string,
    operationPrefix?: string,
  ): { session: TestSession; repairBayDeviceId: string };
}

export function createDevJwtPayload(subject: string): string {
  return JSON.stringify({
    iss: "localhost",
    sub: subject,
    aud: "spacetimedb",
  });
}

export function createOidcJwtPayload(
  subject: string,
  expSeconds: number,
  audience = "sidereal-game",
): string {
  return JSON.stringify({
    iss: "https://auth.dastari.net/realms/dastari",
    sub: subject,
    aud: audience,
    exp: expSeconds,
  });
}

const TEST_ENV_STORE_SYMBOL = Symbol.for("sidereal.spacetimedbTestEnv");

export type TestModuleEnvOverrides = Record<
  string,
  string | null | undefined | ((key: string) => string | null)
>;

/**
 * Temporarily supply test-only `spacetime:sys` `env_get` overrides for Vitest
 * module-harness transactions, always restoring the prior state on exit.
 */
export function withTestModuleEnv<T>(
  overrides: TestModuleEnvOverrides | undefined,
  fn: () => T,
): T {
  const store = globalThis as Record<symbol, unknown>;
  const hadPrevious = TEST_ENV_STORE_SYMBOL in store;
  const previous = store[TEST_ENV_STORE_SYMBOL];
  if (overrides === undefined) {
    delete store[TEST_ENV_STORE_SYMBOL];
  } else {
    store[TEST_ENV_STORE_SYMBOL] = overrides;
  }
  try {
    return fn();
  } finally {
    if (hadPrevious) {
      store[TEST_ENV_STORE_SYMBOL] = previous;
    } else {
      delete store[TEST_ENV_STORE_SYMBOL];
    }
  }
}

/**
 * Boot the production `@sidereal/world` SpacetimeDB module against the real
 * 2.19 WASM datastore (`spacetimedb/server/test-utils`) with deterministic
 * clock and RNG seed, and run production `init`.
 */
export function createWorldTestContext(opts?: {
  startMicros?: bigint;
  rngSeed?: bigint | number | Uint8Array;
  runInit?: boolean;
  operatorIdentity?: string;
}): WorldTestContext {
  // Every world here gives its ships the same ids.
  forgetShipPrefabs();
  forgetAccess();
  forgetFixedCrateMigration();
  const clock = new TestClock(
    new Timestamp(opts?.startMicros ?? DEFAULT_TEST_START_MICROS),
  );
  const operatorIdentity = Identity.fromString(
    opts?.operatorIdentity ?? SHIP_OPERATOR,
  );
  const harness = createModuleTestHarness(world, worldModule, {
    moduleIdentity: operatorIdentity,
    clock,
    rngSeed: opts?.rngSeed ?? DEFAULT_TEST_RNG_SEED,
  });
  // As the module does for each of its reducers: a write in a test moves the same marks.
  const withReducerTx = harness.withReducerTx.bind(harness);
  harness.withReducerTx = (auth, run) =>
    withReducerTx(auth, (ctx) => {
      readEconomy(ctx.db);
      return run(
        watchedContext(ctx as { db: object } & typeof ctx) as typeof ctx,
      );
    });
  const operatorAuth = TestAuth.internal();
  if (opts?.runInit !== false) {
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.init(ctx, {});
    });
  }

  let nextConnectionId = 1n;

  function makeAuthSession(
    subject: string,
    jwtPayload: string,
    connectionIndex?: bigint,
  ): TestSession {
    const connectionId = new ConnectionId(
      connectionIndex ?? nextConnectionId++,
    );
    const auth = TestAuth.fromJwtPayload(jwtPayload, connectionId);
    let identity!: Identity;
    harness.withReducerTx(auth, (ctx) => {
      identity = ctx.sender;
      worldModule.connectSession(ctx, {});
    });
    return { subject, connectionId, auth, identity };
  }

  function advanceMicros(micros: bigint) {
    harness.clock.advance(new TimeDuration(micros));
  }

  function stepWorldTicks(ticks = 1, tickMicros = WORLD_TICK_MICROS) {
    for (let i = 0; i < ticks; i++) {
      advanceMicros(tickMicros);
      const scheduledRow = [...harness.db.movementTimer.iter()][0];
      if (!scheduledRow) {
        throw new Error(
          "movementTimer row missing; ensure init ran before stepWorldTicks",
        );
      }
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.stepWorld(ctx, { scheduledMessage: scheduledRow });
      });
    }
  }

  function stepShipPowerTicks(ticks: number, tickMicros = WORLD_TICK_MICROS) {
    for (let i = 0; i < ticks; i++) {
      advanceMicros(tickMicros);
      harness.withReducerTx(operatorAuth, (ctx) => {
        shipPower.stepShipPower(ctx);
      });
    }
  }

  function configureStarterPrefab(
    pin: PinnedPrefabShip = FED_WREN_PIN,
    operationId = `starter-policy-${pin.prefabId}`,
  ) {
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.operatorSetStarterPrefab(ctx, {
        operationId,
        prefabId: pin.prefabId,
        expectedCatalogRevision: pin.catalogRevision,
        // Many tests know the places aboard the Wren of an earlier plan.
        allowLegacy: true,
      });
    });
  }

  function disconnectPlayer(session: TestSession) {
    harness.withReducerTx(session.auth, (ctx) => {
      worldModule.disconnect(ctx, {});
    });
  }

  function reconnectDevPlayer(session: TestSession, connectionIndex?: bigint) {
    return makeAuthSession(
      session.subject,
      createDevJwtPayload(session.subject),
      connectionIndex,
    );
  }

  function enterPlayer(session: TestSession, name: string) {
    harness.withReducerTx(session.auth, (ctx) => {
      worldModule.enterLab(ctx, { name });
    });
    const active = harness.db.activeCharacterSession.owner.find(
      session.identity,
    );
    if (!active) {
      throw new Error(`No activeCharacterSession after enterLab(${name})`);
    }
    const actor = harness.db.character.id.find(active.characterId);
    if (!actor) {
      throw new Error(`No character row after enterLab(${name})`);
    }
    return { characterId: actor.id, shipId: actor.shipId };
  }

  function upgradeBastionToRepairBay(
    session: TestSession,
    shipId: string,
    operationPrefix = "repair-bay-refit",
  ) {
    const actor = harness.db.character.id.find(
      harness.db.activeCharacterSession.owner.find(session.identity)!
        .characterId,
    )!;
    disconnectPlayer(session);
    const instance = harness.db.constructionInstance.id.find(shipId);
    if (!instance) throw new Error(`Missing constructionInstance ${shipId}`);
    const dryRunOp = `${operationPrefix}-plan`;
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.operatorUpgradePrefabShip(ctx, {
        operationId: dryRunOp,
        dryRun: true,
        shipId,
        expectedSourceBlueprintSha256: FED_BASTION_PIN.blueprintSha256,
        expectedInstanceRevision: instance.revision,
        targetPrefabId: FED_BASTION_PIN.prefabId,
        expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
        fromDryRunOperationId: undefined,
      });
    });
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.operatorUpgradePrefabShip(ctx, {
        operationId: `${operationPrefix}-apply`,
        dryRun: false,
        shipId,
        expectedSourceBlueprintSha256: FED_BASTION_PIN.blueprintSha256,
        expectedInstanceRevision: instance.revision,
        targetPrefabId: FED_BASTION_PIN.prefabId,
        expectedTargetBlueprintSha256: FED_BASTION_REPAIR_PIN.blueprintSha256,
        fromDryRunOperationId: dryRunOp,
      });
    });
    const reconnected = reconnectDevPlayer(session);
    enterPlayer(reconnected, actor.name);
    const bayDevice = [
      ...harness.db.shipPowerDevice.by_ship.filter(shipId),
    ].find(
      (d) =>
        d.mountId === "mount:repair" && d.definition.includes("/drone-bay.lg@"),
    );
    if (!bayDevice) {
      throw new Error(
        `Upgraded Bastion ${shipId} missing mount:repair drone-bay.lg`,
      );
    }
    return { session: reconnected, repairBayDeviceId: bayDevice.id };
  }

  return {
    harness,
    operatorAuth,
    connectDevPlayer(subject: string, connectionIndex?: bigint) {
      return makeAuthSession(
        subject,
        createDevJwtPayload(subject),
        connectionIndex,
      );
    },
    connectOidcPlayer(
      subject: string,
      connectionIndex?: bigint,
      expiresInSeconds = 3600,
      audience = "sidereal-game",
    ) {
      const exp =
        Math.floor(Number(harness.clock.now().microsSinceUnixEpoch) / 1e6) +
        expiresInSeconds;
      return makeAuthSession(
        subject,
        createOidcJwtPayload(subject, exp, audience),
        connectionIndex,
      );
    },
    disconnectPlayer,
    reconnectDevPlayer,
    stepWorldTicks,
    stepShipPowerTicks,
    advanceMicros,
    configureStarterPrefab,
    enterPlayer,
    upgradeBastionToRepairBay,
  };
}
