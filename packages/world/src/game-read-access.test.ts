import { describe, expect, test } from "vitest";
import { buildSuitLockerPolicy } from "@sidereal/sim/inventory-slot-policy";
import { TestAuth } from "spacetimedb/server/test-utils";
import {
  createOidcJwtPayload,
  createWorldTestContext,
  DEFAULT_TEST_START_MICROS,
} from "./module-test-harness";
import { canReadGame } from "./auth";
import {
  reachableCargoContainers,
  reachableCargoItems,
  reachableCargoSlotPolicies,
} from "./scoped-inventory-authority";
import { placedContext, saveCharacter } from "./character-place";
import { ownItemDefinitionPins } from "./item-definition-views";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import * as worldModule from "./index";

describe("game read access & cargo view short-circuits (#758)", () => {
  test("game_read_access writes only when access flips, not on OIDC session refresh or second socket", () => {
    const w = createWorldTestContext();
    const first = w.connectOidcPlayer("access-oidc-1", 1n);
    expect(w.harness.db.gameReadAccess.owner.find(first.identity)).toEqual({
      owner: first.identity,
      allowed: false,
    });
    expect(canReadGame(w.harness.viewContext(first.auth))).toBe(false);

    const bindWithExp = (expOffsetSec: number) => {
      const nowSec = Math.floor(Number(DEFAULT_TEST_START_MICROS) / 1e6);
      const httpAuth = TestAuth.fromJwtPayload(
        createOidcJwtPayload("access-oidc-1", nowSec + expOffsetSec),
        first.connectionId,
      );
      let accessWrites = 0;
      w.harness.withReducerTx(httpAuth, (ctx) => {
        const real = ctx.db.gameReadAccess;
        const wrappedDb = Object.create(ctx.db, {
          gameReadAccess: {
            value: {
              ...real,
              insert: (row: {
                owner: typeof first.identity;
                allowed: boolean;
              }) => {
                accessWrites++;
                return real.insert(row);
              },
              owner: {
                find: (owner: typeof first.identity) => real.owner.find(owner),
                update: (row: {
                  owner: typeof first.identity;
                  allowed: boolean;
                }) => {
                  accessWrites++;
                  return real.owner.update(row);
                },
              },
            },
          },
        });
        const wrappedCtx = new Proxy(ctx, {
          get(target, prop) {
            if (prop === "db") return wrappedDb;
            const v = Reflect.get(target, prop, target);
            return typeof v === "function" ? v.bind(target) : v;
          },
        });
        worldModule.bindGameSession(wrappedCtx, {
          connectionId: first.connectionId.toHexString(),
        });
      });
      return accessWrites;
    };

    // Binding first OIDC session flips allowed false -> true (1 write).
    expect(bindWithExp(600)).toBe(1);
    expect(w.harness.db.gameReadAccess.owner.find(first.identity)).toEqual({
      owner: first.identity,
      allowed: true,
    });
    expect(canReadGame(w.harness.viewContext(first.auth))).toBe(true);

    // Refreshing the token expiry updates auth_session but does NOT rewrite game_read_access (0 writes).
    expect(bindWithExp(1200)).toBe(0);
    expect(canReadGame(w.harness.viewContext(first.auth))).toBe(true);

    // Connecting and disconnecting a second pending socket for the same owner keeps allowed true.
    const second = w.connectOidcPlayer("access-oidc-1", 2n);
    expect(
      w.harness.db.gameReadAccess.owner.find(first.identity)?.allowed,
    ).toBe(true);
    w.disconnectPlayer(second);
    expect(
      w.harness.db.gameReadAccess.owner.find(first.identity)?.allowed,
    ).toBe(true);

    // Disconnecting the final bound socket immediately flips allowed true -> false.
    w.disconnectPlayer(first);
    expect(
      w.harness.db.gameReadAccess.owner.find(first.identity)?.allowed,
    ).toBe(false);
    expect(canReadGame(w.harness.viewContext(first.auth))).toBe(false);
  });

  test("enterLab skips redundant character update when already connected", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("enter-idempotent");
    w.enterPlayer(alice, "Alice");

    let characterUpdates = 0;
    w.harness.withReducerTx(alice.auth, (ctx) => {
      const real = ctx.db.character;
      const wrappedDb = Object.create(ctx.db, {
        character: {
          value: {
            ...real,
            id: {
              find: (id: string) => real.id.find(id),
              update: (row: Parameters<typeof real.id.update>[0]) => {
                characterUpdates++;
                return real.id.update(row);
              },
              delete: (id: string) => real.id.delete(id),
            },
          },
        },
      });
      const wrappedCtx = new Proxy(ctx, {
        get(target, prop) {
          if (prop === "db") return wrappedDb;
          const v = Reflect.get(target, prop, target);
          return typeof v === "function" ? v.bind(target) : v;
        },
      });
      worldModule.enterLab(wrappedCtx, {
        name: "Alice",
      });
    });
    expect(characterUpdates).toBe(0);
  });

  test("reachableCargoSlotPolicies skips item inspection when no nearby container has a slot policy", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("cargo-policy-skip");
    const { characterId, shipId } = w.enterPlayer(alice, "Alice");
    const deckId =
      w.harness.db.constructionLocation.characterId.find(characterId)!.deckId;
    const crateScope = [
      ...w.harness.db.inventoryContainerScope.by_instance_deck.filter([
        shipId,
        deckId,
      ]),
    ].find(
      (m) =>
        m.rootContainerId === m.containerId &&
        m.lifecycle === "active" &&
        !w.harness.db.inventoryContainerSlotPolicy.containerId.find(
          m.containerId,
        ),
    );
    expect(crateScope).toBeDefined();

    // Stand right beside the non-policy crate so it is within reach.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const actor = ctx.db.character.id.find(characterId)!;
      ctx.db.character.id.update({
        ...actor,
        localX: crateScope!.accessX,
        localY: crateScope!.accessY,
      });
    });

    const viewCtx = w.harness.viewContext(alice.auth);
    let itemReads = 0;
    const realMembership = viewCtx.db.inventoryItemMembership;
    const wrappedDb = Object.create(viewCtx.db, {
      inventoryItemMembership: {
        value: {
          ...realMembership,
          by_root: {
            filter: (root: string) => {
              itemReads++;
              return realMembership.by_root.filter(root);
            },
          },
        },
      },
    });

    expect(
      reachableCargoSlotPolicies({
        ...viewCtx,
        db: wrappedDb,
      } as typeof viewCtx),
    ).toEqual([]);
    expect(itemReads).toBe(0);
  });

  test("reachableCargoSlotPolicies reads root policy containers without inspecting items and still denies unauthorized viewers", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("cargo-policy-root-owner");
    const { characterId, shipId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("cargo-policy-root-guest");
    const { characterId: bobId } = w.enterPlayer(bob, "Bob");
    const deckId =
      w.harness.db.constructionLocation.characterId.find(characterId)!.deckId;
    const crateScope = [
      ...w.harness.db.inventoryContainerScope.by_instance_deck.filter([
        shipId,
        deckId,
      ]),
    ].find(
      (m) => m.rootContainerId === m.containerId && m.lifecycle === "active",
    )!;
    expect(crateScope).toBeDefined();
    const preset = buildSuitLockerPolicy("suit-locker-glass");

    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const container = ctx.db.inventoryContainer.id.find(
        crateScope.containerId,
      )!;
      ctx.db.inventoryContainer.id.update({
        ...container,
        width: preset.width,
        height: preset.height,
      });
      if (
        !ctx.db.inventoryContainerSlotPolicy.containerId.find(
          crateScope.containerId,
        )
      ) {
        ctx.db.inventoryContainerSlotPolicy.insert({
          containerId: crateScope.containerId,
          instanceId: shipId,
          fixtureKind: preset.policy.fixtureKind,
          policyJson: JSON.stringify(preset.policy),
          revision: 1n,
        });
      }
      const actor = ctx.db.character.id.find(characterId)!;
      saveCharacter(ctx, {
        ...actor,
        localX: crateScope.accessX,
        localY: crateScope.accessY,
      });
      // Place Bob at the exact same spot without ship access/grant.
      const guest = ctx.db.character.id.find(bobId)!;
      saveCharacter(ctx, {
        ...guest,
        shipId,
        localX: crateScope.accessX,
        localY: crateScope.accessY,
      });
      const bobLoc = ctx.db.constructionLocation.characterId.find(bobId);
      if (bobLoc) {
        ctx.db.constructionLocation.characterId.update({
          ...bobLoc,
          instanceId: shipId,
          deckId,
        });
      }
    });

    const aliceCtx = w.harness.viewContext(alice.auth);
    let membershipReads = 0;
    let itemReads = 0;
    const realMembership = aliceCtx.db.inventoryItemMembership;
    const realItems = aliceCtx.db.inventoryItem;
    const wrappedDb = Object.create(aliceCtx.db, {
      inventoryItemMembership: {
        value: {
          ...realMembership,
          by_root: {
            filter: (root: string) => {
              membershipReads++;
              return realMembership.by_root.filter(root);
            },
          },
        },
      },
      inventoryItem: {
        value: {
          ...realItems,
          id: {
            find: (id: string) => {
              itemReads++;
              return realItems.id.find(id);
            },
          },
        },
      },
    });

    const policies = reachableCargoSlotPolicies({
      ...aliceCtx,
      db: wrappedDb,
    } as typeof aliceCtx);
    expect(policies.map((p) => p.containerId)).toContain(
      crateScope.containerId,
    );
    expect(membershipReads).toBe(0);
    expect(itemReads).toBe(0);

    // Unauthorized guest at the exact same coordinates must not see the policy.
    expect(reachableCargoSlotPolicies(w.harness.viewContext(bob.auth))).toEqual(
      [],
    );
  });

  test("character_cargo_reach avoids position reads on unchanged walk steps and falls back on stamp mismatch", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("cargo-reach-cache");
    const { characterId, shipId } = w.enterPlayer(alice, "Alice");
    const deckId =
      w.harness.db.constructionLocation.characterId.find(characterId)!.deckId;
    const crateScope = [
      ...w.harness.db.inventoryContainerScope.by_instance_deck.filter([
        shipId,
        deckId,
      ]),
    ].find(
      (m) => m.rootContainerId === m.containerId && m.lifecycle === "active",
    )!;
    expect(crateScope).toBeDefined();

    // Move right beside the crate via saveCharacter so character_cargo_reach is populated.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const actor = ctx.db.character.id.find(characterId)!;
      saveCharacter(ctx, {
        ...actor,
        localX: crateScope.accessX,
        localY: crateScope.accessY,
      });
    });

    const reachRow = w.harness.db.characterCargoReach.id.find(characterId);
    expect(reachRow).toBeDefined();
    expect(JSON.parse(reachRow!.rootsJson)).toContain(crateScope.containerId);

    // A small step still in reach of the same crate must not rewrite character_cargo_reach.
    let reachWrites = 0;
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const realReach = ctx.db.characterCargoReach;
      const wrappedDb = Object.create(ctx.db, {
        characterCargoReach: {
          value: {
            ...realReach,
            id: {
              ...realReach.id,
              update: (r: Parameters<typeof realReach.id.update>[0]) => {
                reachWrites++;
                return realReach.id.update(r);
              },
            },
          },
        },
      });
      const wrappedCtx = new Proxy(ctx, {
        get(target, prop, receiver) {
          if (prop === "db") return wrappedDb;
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const actor = ctx.db.character.id.find(characterId)!;
      saveCharacter(wrappedCtx, {
        ...actor,
        localX: crateScope.accessX + 0.05,
        localY: crateScope.accessY,
      });
    });
    expect(reachWrites).toBe(0);

    // With placedContext (as in real views), none of the three cargo views touch raw `character`.
    const rawView = w.harness.viewContext(alice.auth);
    let rawCharacterReads = 0;
    const realCharacter = rawView.db.character;
    const trackedView = placedContext({
      ...rawView,
      db: Object.create(rawView.db, {
        character: {
          value: {
            ...realCharacter,
            id: {
              find: (id: string) => {
                rawCharacterReads++;
                return realCharacter.id.find(id);
              },
            },
            by_owner: {
              filter: (
                owner: Parameters<typeof realCharacter.by_owner.filter>[0],
              ) => {
                rawCharacterReads++;
                return realCharacter.by_owner.filter(owner);
              },
            },
          },
        },
      }),
    } as typeof rawView);

    const containers = reachableCargoContainers(trackedView);
    const items = reachableCargoItems(trackedView);
    const policies = reachableCargoSlotPolicies(trackedView);
    expect(containers.map((c) => c.id)).toContain(crateScope.containerId);
    expect(Array.isArray(items)).toBe(true);
    expect(Array.isArray(policies)).toBe(true);
    expect(rawCharacterReads).toBe(0);

    // Corrupting the stamp forces live fallback and still returns the exact same containers.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      const row = ctx.db.characterCargoReach.id.find(characterId)!;
      ctx.db.characterCargoReach.id.update({
        ...row,
        stamp: "stale-stamp",
        rootsJson: "[]",
      });
    });
    expect(
      reachableCargoContainers(
        placedContext(w.harness.viewContext(alice.auth)),
      ).map((c) => c.id),
    ).toContain(crateScope.containerId);
  });

  test("reachableCargoContainers skips item reads for flat roots and never reads the plan of the ship", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("cargo-containers-flat");
    const { characterId, shipId } = w.enterPlayer(alice, "Alice");
    const deckId =
      w.harness.db.constructionLocation.characterId.find(characterId)!.deckId;
    const crateScope = [
      ...w.harness.db.inventoryContainerScope.by_instance_deck.filter([
        shipId,
        deckId,
      ]),
    ].find(
      (m) => m.rootContainerId === m.containerId && m.lifecycle === "active",
    )!;
    expect(crateScope).toBeDefined();
    // Remove nested child containers under the root so this test exercises the flat-root fast path.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      for (const m of [
        ...ctx.db.inventoryContainerScope.by_root.filter(
          crateScope.containerId,
        ),
      ]) {
        if (m.containerId !== crateScope.containerId) {
          ctx.db.inventoryContainerScope.containerId.delete(m.containerId);
          ctx.db.inventoryContainer.id.delete(m.containerId);
        }
      }
      const actor = ctx.db.character.id.find(characterId)!;
      saveCharacter(ctx, {
        ...actor,
        localX: crateScope.accessX,
        localY: crateScope.accessY,
      });
    });

    const rawView = w.harness.viewContext(alice.auth);
    let instanceReads = 0;
    let itemReads = 0;
    const realInstance = rawView.db.constructionInstance;
    const realMembership = rawView.db.inventoryItemMembership;
    const trackedView = placedContext({
      ...rawView,
      db: Object.create(rawView.db, {
        constructionInstance: {
          value: {
            ...realInstance,
            id: {
              find: (id: string) => {
                instanceReads++;
                return realInstance.id.find(id);
              },
            },
          },
        },
        inventoryItemMembership: {
          value: {
            ...realMembership,
            by_root: {
              filter: (root: string) => {
                itemReads++;
                return realMembership.by_root.filter(root);
              },
            },
          },
        },
      }),
    } as typeof rawView);

    const containers = reachableCargoContainers(trackedView);
    expect(containers.map((c) => c.id)).toContain(crateScope.containerId);
    expect(itemReads).toBe(0);
    expect(instanceReads).toBe(0);
  });

  test("reachableCargoSlotPolicies gates before reach/instance reads when the deck has no policies", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("cargo-policy-deck-gate");
    const { characterId, shipId } = w.enterPlayer(alice, "Alice");
    const deckId =
      w.harness.db.constructionLocation.characterId.find(characterId)!.deckId;
    // Remove all slot policies on this deck so the deck has crates but zero policies.
    w.harness.withReducerTx(w.operatorAuth, (ctx) => {
      for (const m of [
        ...ctx.db.inventoryContainerScope.by_instance_deck.filter([
          shipId,
          deckId,
        ]),
      ]) {
        if (ctx.db.inventoryContainerSlotPolicy.containerId.find(m.containerId))
          ctx.db.inventoryContainerSlotPolicy.containerId.delete(m.containerId);
      }
    });

    const rawView = w.harness.viewContext(alice.auth);
    let reachReads = 0;
    let instanceReads = 0;
    const realReach = rawView.db.characterCargoReach;
    const realInstance = rawView.db.constructionInstance;
    const trackedView = placedContext({
      ...rawView,
      db: Object.create(rawView.db, {
        characterCargoReach: {
          value: {
            ...realReach,
            id: {
              find: (id: string) => {
                reachReads++;
                return realReach.id.find(id);
              },
            },
          },
        },
        constructionInstance: {
          value: {
            ...realInstance,
            id: {
              find: (id: string) => {
                instanceReads++;
                return realInstance.id.find(id);
              },
            },
          },
        },
      }),
    } as typeof rawView);

    expect(reachableCargoSlotPolicies(trackedView)).toEqual([]);
    expect(reachReads).toBe(0);
    expect(instanceReads).toBe(0);
  });

  test("ownItemDefinitionPins skips characterSight for the ship owner on their own ship", () => {
    const w = createWorldTestContext();
    w.configureStarterPrefab(FED_WREN_PIN);
    const alice = w.connectDevPlayer("pins-owner-gate");
    w.enterPlayer(alice, "Alice");

    const rawView = w.harness.viewContext(alice.auth);
    let sightReads = 0;
    const realSight = rawView.db.characterSight;
    const trackedView = placedContext({
      ...rawView,
      db: Object.create(rawView.db, {
        characterSight: {
          value: {
            ...realSight,
            id: {
              find: (id: string) => {
                sightReads++;
                return realSight.id.find(id);
              },
            },
          },
        },
      }),
    } as typeof rawView);

    const pins = ownItemDefinitionPins(trackedView);
    expect(Array.isArray(pins)).toBe(true);
    expect(sightReads).toBe(0);
  });
});
