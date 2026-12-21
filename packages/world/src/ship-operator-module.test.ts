import { describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import {
  DEFAULT_SHIP_OPERATOR,
  OPERATOR_IDENTITY_ENV_KEY,
} from "./ship-operator";
import {
  createWorldTestContext,
  withTestModuleEnv,
} from "./module-test-harness";

const ALT_OPERATOR =
  "a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0";

describe("production world module: operator env resolution in real WASM transactions", () => {
  test("preserves default operator authority when SIDEREAL_OPERATOR_IDENTITY is unset", () => {
    const worldCtx = createWorldTestContext();
    const { harness, operatorAuth } = worldCtx;

    // Default operator commits through a real reducer transaction.
    worldCtx.configureStarterPrefab(FED_WREN_PIN, "op-default-unset-01");
    expect(harness.db.shipPolicy.id.find("global")?.starterPrefabId).toBe(
      FED_WREN_PIN.prefabId,
    );
    expect(
      harness.db.shipOperatorOperation.operationId
        .find("op-default-unset-01")
        ?.principal.toHexString(),
    ).toBe(DEFAULT_SHIP_OPERATOR);

    // Non-operator player cannot invoke operator reducers.
    const player = worldCtx.connectDevPlayer("player-unset-op");
    expect(() => {
      harness.withReducerTx(player.auth, (ctx) => {
        worldModule.operatorSetStarterPrefab(ctx, {
          operationId: "op-default-unset-denied",
          prefabId: "",
          expectedCatalogRevision: "",
          allowLegacy: false,
        });
      });
    }).toThrow(/Deployment operator required/);
    expect(
      harness.db.shipOperatorOperation.operationId.find(
        "op-default-unset-denied",
      ),
    ).toBeNull();

    // `ctx.env` itself reads as unset without throwing through the Vitest shim.
    harness.withReducerTx(operatorAuth, (ctx) => {
      expect(ctx.env[OPERATOR_IDENTITY_ENV_KEY]).toBeUndefined();
      expect(ctx.env.get(OPERATOR_IDENTITY_ENV_KEY)).toBeNull();
    });
  });

  test("honors SIDEREAL_OPERATOR_IDENTITY override and revokes default operator in real transactions", () => {
    withTestModuleEnv({ [OPERATOR_IDENTITY_ENV_KEY]: ALT_OPERATOR }, () => {
      // A harness whose internal identity is the old default production operator
      // can initialize (config is valid) but is rejected on operator reducers.
      const defaultIdentityCtx = createWorldTestContext();
      expect(() => {
        defaultIdentityCtx.configureStarterPrefab(
          FED_WREN_PIN,
          "op-override-old-default",
        );
      }).toThrow(/Deployment operator required/);
      expect(
        defaultIdentityCtx.harness.db.shipPolicy.id.find("global"),
      ).toBeNull();

      // A harness whose internal identity matches the configured override commits.
      const overrideIdentityCtx = createWorldTestContext({
        operatorIdentity: ALT_OPERATOR,
      });
      overrideIdentityCtx.configureStarterPrefab(
        FED_WREN_PIN,
        "op-override-active-01",
      );
      expect(
        overrideIdentityCtx.harness.db.shipPolicy.id.find("global")
          ?.starterPrefabId,
      ).toBe(FED_WREN_PIN.prefabId);
      expect(
        overrideIdentityCtx.harness.db.shipOperatorOperation.operationId
          .find("op-override-active-01")
          ?.principal.toHexString(),
      ).toBe(ALT_OPERATOR);
    });
  });

  test("fails closed in init and operator reducers when SIDEREAL_OPERATOR_IDENTITY is invalid", () => {
    withTestModuleEnv({ [OPERATOR_IDENTITY_ENV_KEY]: "invalid-hex" }, () => {
      expect(() => createWorldTestContext()).toThrow(
        "Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration",
      );

      const uninitialized = createWorldTestContext({ runInit: false });
      expect(() => {
        uninitialized.configureStarterPrefab(FED_WREN_PIN, "op-invalid-env-01");
      }).toThrow(
        "Invalid SIDEREAL_OPERATOR_IDENTITY environment configuration",
      );
      expect(uninitialized.harness.db.shipPolicy.id.find("global")).toBeNull();
    });
  });

  test("fails closed without fallback when host env_get throws an exception", () => {
    for (const message of [
      "Unsupported SpacetimeDB host syscall in module unit test: env_get",
      "host env_get failed",
    ]) {
      withTestModuleEnv(
        {
          [OPERATOR_IDENTITY_ENV_KEY]: () => {
            throw new Error(message);
          },
        },
        () => {
          expect(() => createWorldTestContext()).toThrow(message);

          const uninitialized = createWorldTestContext({ runInit: false });
          expect(() => {
            uninitialized.configureStarterPrefab(
              FED_WREN_PIN,
              "op-host-err-01",
            );
          }).toThrow(message);
          expect(
            uninitialized.harness.db.shipPolicy.id.find("global"),
          ).toBeNull();
        },
      );
    }
  });
});
