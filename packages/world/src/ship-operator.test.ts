import { describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";

vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class SenderError extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});

import {
  DEFAULT_SHIP_OPERATOR,
  OPERATOR_IDENTITY_ENV_KEY,
  SHIP_OPERATOR,
  isCanonicalOperatorIdentity,
  isShipOperator,
  parseOperatorIdentity,
  requireShipOperator,
  resolveShipOperator,
  validateShipOperatorConfig,
  type OperatorContext,
} from "./ship-operator";
import { setStarterPrefab } from "./ship-policy";

const ALT_OPERATOR =
  "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0";
const PLAYER_IDENTITY =
  "1111111111111111111111111111111111111111111111111111111111111111";

const ctxWith = (
  senderHex: string,
  env?: OperatorContext["env"],
): OperatorContext => ({
  sender: { toHexString: () => senderHex },
  ...(env !== undefined ? { env } : {}),
});

describe("typed persistent operator identity configuration", () => {
  it("preserves the exact default production operator when env is absent or unset", () => {
    expect(SHIP_OPERATOR).toBe(DEFAULT_SHIP_OPERATOR);
    expect(isCanonicalOperatorIdentity(DEFAULT_SHIP_OPERATOR)).toBe(true);

    for (const ctx of [
      ctxWith(DEFAULT_SHIP_OPERATOR),
      ctxWith(DEFAULT_SHIP_OPERATOR, {}),
      ctxWith(DEFAULT_SHIP_OPERATOR, {
        [OPERATOR_IDENTITY_ENV_KEY]: undefined,
      }),
      ctxWith(DEFAULT_SHIP_OPERATOR, { [OPERATOR_IDENTITY_ENV_KEY]: null }),
    ]) {
      expect(resolveShipOperator(ctx)).toEqual({
        ok: true,
        identity: DEFAULT_SHIP_OPERATOR,
        source: "default",
      });
      expect(validateShipOperatorConfig(ctx)).toBe(DEFAULT_SHIP_OPERATOR);
      expect(isShipOperator(ctx)).toBe(true);
      expect(() => requireShipOperator(ctx)).not.toThrow();
    }

    const playerCtx = ctxWith(PLAYER_IDENTITY, {});
    expect(isShipOperator(playerCtx)).toBe(false);
    expect(() => requireShipOperator(playerCtx)).toThrow(
      /Deployment operator required/,
    );
  });

  it("honors a valid deployment override and revokes default production operator authority", () => {
    const overrideEnv = { [OPERATOR_IDENTITY_ENV_KEY]: ALT_OPERATOR };

    const altCtx = ctxWith(ALT_OPERATOR, overrideEnv);
    expect(resolveShipOperator(altCtx)).toEqual({
      ok: true,
      identity: ALT_OPERATOR,
      source: "env",
    });
    expect(validateShipOperatorConfig(altCtx)).toBe(ALT_OPERATOR);
    expect(isShipOperator(altCtx)).toBe(true);
    expect(() => requireShipOperator(altCtx)).not.toThrow();

    // Default production identity must NOT remain authorized when overridden.
    const defaultCtx = ctxWith(DEFAULT_SHIP_OPERATOR, overrideEnv);
    expect(isShipOperator(defaultCtx)).toBe(false);
    expect(() => requireShipOperator(defaultCtx)).toThrow(
      /Deployment operator required/,
    );

    const playerCtx = ctxWith(PLAYER_IDENTITY, overrideEnv);
    expect(isShipOperator(playerCtx)).toBe(false);
    expect(() => requireShipOperator(playerCtx)).toThrow(
      /Deployment operator required/,
    );
  });

  it("strictly validates and fails closed on every invalid configured value without echoing it", () => {
    const invalidValues: unknown[] = [
      "",
      " ",
      "   ",
      ` ${ALT_OPERATOR}`,
      `${ALT_OPERATOR} `,
      ALT_OPERATOR.toUpperCase(),
      `A${ALT_OPERATOR.slice(1)}`,
      `0x${ALT_OPERATOR}`,
      `0x${ALT_OPERATOR.slice(2)}`,
      ALT_OPERATOR.slice(0, 63),
      `${ALT_OPERATOR}0`,
      "g".repeat(64),
      "0".repeat(64),
      "not-an-identity",
      123,
      true,
      {},
    ];

    for (const raw of invalidValues) {
      const parsed = parseOperatorIdentity(raw);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.reason).toBe(
          "Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration",
        );
        if (typeof raw === "string" && raw.trim().length > 2) {
          expect(parsed.reason).not.toContain(raw);
        }
      }

      const env = {
        [OPERATOR_IDENTITY_ENV_KEY]: raw as string,
      };
      // Fails closed for default operator, alternate operator, and literal match.
      for (const sender of [
        DEFAULT_SHIP_OPERATOR,
        ALT_OPERATOR,
        typeof raw === "string" ? raw : PLAYER_IDENTITY,
      ]) {
        const ctx = ctxWith(sender, env);
        expect(isShipOperator(ctx)).toBe(false);
        expect(() => validateShipOperatorConfig(ctx)).toThrow(
          "Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration",
        );
        expect(() => requireShipOperator(ctx)).toThrow(
          "Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration",
        );
      }
    }
  });

  it("keeps module unit-test env_get stub compatible while failing closed on real host errors", () => {
    const testStubEnv = Object.defineProperty({}, OPERATOR_IDENTITY_ENV_KEY, {
      get() {
        throw new Error(
          "Unsupported SpacetimeDB host syscall in module unit test: env_get",
        );
      },
    }) as OperatorContext["env"];

    const stubDefaultCtx = ctxWith(DEFAULT_SHIP_OPERATOR, testStubEnv);
    expect(resolveShipOperator(stubDefaultCtx)).toEqual({
      ok: true,
      identity: DEFAULT_SHIP_OPERATOR,
      source: "default",
    });
    expect(isShipOperator(stubDefaultCtx)).toBe(true);
    expect(() => requireShipOperator(stubDefaultCtx)).not.toThrow();
    expect(isShipOperator(ctxWith(PLAYER_IDENTITY, testStubEnv))).toBe(false);

    const hostFailureEnv = Object.defineProperty(
      {},
      OPERATOR_IDENTITY_ENV_KEY,
      {
        get() {
          throw new Error("host env_get failed");
        },
      },
    ) as OperatorContext["env"];

    const hostErrCtx = ctxWith(DEFAULT_SHIP_OPERATOR, hostFailureEnv);
    expect(() => resolveShipOperator(hostErrCtx)).toThrow(
      "host env_get failed",
    );
    expect(() => validateShipOperatorConfig(hostErrCtx)).toThrow(
      "host env_get failed",
    );
    expect(() => isShipOperator(hostErrCtx)).toThrow("host env_get failed");
    expect(() => requireShipOperator(hostErrCtx)).toThrow(
      "host env_get failed",
    );
  });

  it("enforces configured operator authority in real operator reducers without mutating state on denial", () => {
    const policies = new Map<string, any>();
    const ops = new Map<string, any>();
    const db = {
      shipPolicy: {
        id: {
          find: (id: string) => policies.get(id),
          update: (row: any) => policies.set(row.id, row),
        },
        insert: (row: any) => policies.set(row.id, row),
      },
      shipOperatorOperation: {
        operationId: {
          find: (id: string) => ops.get(id),
        },
        insert: (row: any) => ops.set(row.operationId, row),
      },
    };
    const makeReducerCtx = (senderHex: string, env?: OperatorContext["env"]) =>
      ({
        db,
        sender: Identity.fromString(senderHex),
        timestamp: { microsSinceUnixEpoch: 1_000_000n },
        env,
      }) as unknown as Parameters<typeof setStarterPrefab>[0];

    const args = {
      operationId: "op-env-override-01",
      prefabId: "",
      expectedCatalogRevision: "",
      allowLegacy: false,
    };

    // Invalid configured operator identity rejects even the default operator.
    expect(() =>
      setStarterPrefab(
        makeReducerCtx(DEFAULT_SHIP_OPERATOR, {
          [OPERATOR_IDENTITY_ENV_KEY]: "invalid-hex",
        }),
        args,
      ),
    ).toThrow("Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration");
    expect(policies.size).toBe(0);
    expect(ops.size).toBe(0);

    // Valid override rejects the old default operator and normal players.
    const overrideEnv = { [OPERATOR_IDENTITY_ENV_KEY]: ALT_OPERATOR };
    expect(() =>
      setStarterPrefab(
        makeReducerCtx(DEFAULT_SHIP_OPERATOR, overrideEnv),
        args,
      ),
    ).toThrow(/Deployment operator required/);
    expect(() =>
      setStarterPrefab(makeReducerCtx(PLAYER_IDENTITY, overrideEnv), args),
    ).toThrow(/Deployment operator required/);
    expect(policies.size).toBe(0);
    expect(ops.size).toBe(0);

    // Configured override identity commits and records the exact principal.
    setStarterPrefab(makeReducerCtx(ALT_OPERATOR, overrideEnv), args);
    expect(policies.get("global")?.operationId).toBe(args.operationId);
    expect(ops.get(args.operationId)?.principal.toHexString()).toBe(
      ALT_OPERATOR,
    );
  });
});
