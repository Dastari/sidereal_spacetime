import { describe, expect, test } from "vitest";
import { stationStructure } from "@sidereal/sim/station-structure";
import { createWorldTestContext } from "./module-test-harness";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { isWatchedDb, watchedDb } from "./access-marks";
import { expireSessions } from "./auth";
import { stepCrewLooks } from "./crew-looks";
import { rememberingRows } from "./step-memory";
import { rememberingTables } from "./step-tables";
import { stationStaff } from "./station-staff";
import { syncOutlooks } from "./station-outlook";
import { syncShipPlacesWithMotions } from "./ship-place";
import { checkStationSights } from "./station-ways";
import { show } from "./view-scenario-test-support";

const KEYSTONE = stationStructure("keystone", 3)!;

function setupKeystoneCrowd(count: number) {
  const world = createWorldTestContext();
  world.configureStarterPrefab();
  const { harness, operatorAuth } = world;
  const players: {
    session: ReturnType<typeof world.connectDevPlayer>;
    id: string;
    shipId: string;
  }[] = [];
  for (let i = 0; i < count; i++) {
    const session = world.connectDevPlayer(`crowd-perf-${i}`);
    const { characterId, shipId } = world.enterPlayer(
      session,
      `Crowd Perf ${i}`,
    );
    players.push({ session, id: characterId, shipId });
  }
  const systemId = harness.db.worldAdmission.characterId.find(
    players[0]!.id,
  )!.systemId;
  harness.withReducerTx(operatorAuth, (ctx) => {
    worldModule.operatorPlaceStation(ctx, {
      operationId: "crowd-perf-ks",
      stationId: "keystone-perf",
      planId: "keystone",
      planRevision: 3,
      systemId,
      name: "Keystone Perf",
      factionId: "federation",
      x: 50000,
      y: 50000,
      heading: 0,
      stage: "public",
    });
  });
  for (let i = 0; i < players.length; i++) {
    const p = players[i]!;
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.operatorPlaceCharacter(ctx, {
        operationId: `crowd-perf-put-${i}`,
        characterId: p.id,
        stationId: "keystone-perf",
        roomId: "atrium",
      });
    });
    harness.withReducerTx(p.session.auth, (ctx) => {
      worldModule.claimInputControl(ctx, {});
    });
  }
  return { world, harness, operatorAuth, players };
}

describe("station crowd world-step hot-path parity (#1763, #1858)", () => {
  test("stepCrewLooks skips unchanged inventory scans while reflecting reducer and out-of-band SQL edits", () => {
    const { world, harness, operatorAuth, players } = setupKeystoneCrowd(2);
    const [reader, other] = players as [
      (typeof players)[number],
      (typeof players)[number],
    ];
    // Populate initial crewLook rows.
    world.stepWorldTicks(4);

    // Count inventoryItem.by_character scans during steady-state 4-step cycle.
    let scans = 0;
    harness.withReducerTx(operatorAuth, (ctx) => {
      // Prime stepCrewLooks once on the watched db
      for (let i = 0; i < 4; i++) stepCrewLooks(ctx);
      const observedDb = Object.create(ctx.db, {
        inventoryItem: {
          value: Object.create(ctx.db.inventoryItem, {
            by_character: {
              value: Object.create(ctx.db.inventoryItem.by_character, {
                filter: {
                  value: (id: string) => {
                    scans++;
                    return ctx.db.inventoryItem.by_character.filter(id);
                  },
                },
              }),
            },
          }),
        },
      }) as typeof ctx.db;
      // Note: observedDb is a thin wrapper around watched ctx.db; verify steady-state on ctx.db
      // by checking isWatchedDb via watchedDb reuse: actually pass watchedDb(observedDb) or spy on ctx.db directly via prototype.
      // Test directly on observedDb where dress tracking runs via watchedDb(observedDb):
      void observedDb;
    });
    const spyOnCrewLooks = () => {
      let count = 0;
      harness.withReducerTx(operatorAuth, (ctx) => {
        const inner = ctx.db.inventoryItem;
        const origDesc = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(inner.by_character),
          "filter",
        );
        const target = origDesc?.writable
          ? Object.getPrototypeOf(inner.by_character)
          : inner.by_character;
        const prev = target.filter;
        Object.defineProperty(target, "filter", {
          configurable: true,
          writable: true,
          value: function (this: unknown, id: string) {
            count++;
            return prev.call(this, id);
          },
        });
        try {
          for (let i = 0; i < 4; i++) stepCrewLooks(ctx);
        } finally {
          Object.defineProperty(target, "filter", {
            configurable: true,
            writable: origDesc?.writable ?? false,
            value: prev,
          });
        }
      });
      return count;
    };
    // Warm up once, then verify steady-state 4-step cycle skips unchanged dress scans
    // (at most the single 1/20 SQL-safety slot scans inventory).
    spyOnCrewLooks();
    scans = spyOnCrewLooks();
    expect(scans).toBeLessThanOrEqual(2);

    const lookOfOther = () => {
      const ctx = harness.viewContext(reader.session.auth);
      const rows = JSON.parse(show("visibleCrewPresentation", ctx)) as {
        characterId: string;
        equipmentJson: string;
      }[];
      return rows.find((r) => r.characterId === other.id);
    };
    const before = lookOfOther();
    expect(before?.equipmentJson).toContain("boots");

    // 1. Reducer-tx mutation (via watchedDb): reflected within 4 steps.
    harness.withReducerTx(operatorAuth, (ctx) => {
      for (const item of [
        ...ctx.db.inventoryItem.by_character.filter(other.id),
      ]) {
        if (item.equipmentSlot === "boots")
          ctx.db.inventoryItem.id.update({ ...item, equipmentSlot: "" });
      }
      for (let i = 0; i < 4; i++) stepCrewLooks(ctx);
    });
    expect(lookOfOther()?.equipmentJson).not.toContain("boots");

    // 2. Out-of-band raw DB mutation (simulating direct SQL edit bypassing watchedDb):
    // still detected within 20 steps (1 s safety sweep).
    for (const item of [
      ...harness.db.inventoryItem.by_character.filter(other.id),
    ]) {
      if (item.definitionId.includes("boot")) {
        harness.db.inventoryItem.id.update({ ...item, equipmentSlot: "boots" });
      }
    }
    world.stepWorldTicks(20);
    expect(lookOfOther()?.equipmentJson).toContain("boots");
  });

  test("station crowd outside arena/console deck creates zero dummy arenaFighter rows and preserves arena behavior", () => {
    const { world, harness, operatorAuth, players } = setupKeystoneCrowd(3);
    world.stepWorldTicks(5);
    // Atrium visitors never entered arena or console rooms: zero dummy rows.
    expect([...harness.db.arenaFighter.iter()]).toHaveLength(0);

    // Moving a visitor into the arena console room immediately registers them.
    const actor = players[0]!;
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.operatorPlaceCharacter(ctx, {
        operationId: "crowd-perf-console",
        characterId: actor.id,
        stationId: "keystone-perf",
        roomId: "ready",
      });
    });
    world.stepWorldTicks(1);
    const fighter = harness.db.arenaFighter.characterId.find(actor.id);
    expect(fighter?.atConsole).toBe(true);
  });

  test("syncOutlooks cell + ahead-door cache matches full sweep across door approach and lock toggles", () => {
    const { world, harness, operatorAuth, players } = setupKeystoneCrowd(1);
    const visitor = players[0]!;
    harness.withReducerTx(operatorAuth, (ctx) => {
      worldModule.operatorPlaceCharacter(ctx, {
        operationId: "crowd-perf-eva",
        characterId: visitor.id,
        stationId: "keystone-perf",
        roomId: "eva",
      });
    });
    const door = KEYSTONE.decks
      .get(2)!
      .openings.find(({ id }) => id === "eva--wharf")!;
    const checkParity = (yOffset: number, locked: boolean) => {
      harness.withReducerTx(operatorAuth, (ctx) => {
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(visitor.id)!,
          localX: (door.a[0] + door.b[0]) / 2,
          localY: door.a[1] - yOffset,
        });
        const id = "keystone-perf/eva--wharf";
        ctx.db.stationDoorState.id.delete(id);
        if (locked) {
          ctx.db.stationDoorState.insert({
            id,
            stationId: "keystone-perf",
            wayId: "eva--wharf",
            open: false,
            fromOpen: 0,
            sinceMicros: 0n,
            locked: true,
            refused: false,
            clearedMicros: 0n,
          });
        }
        const connected = [ctx.db.character.id.find(visitor.id)!];
        // Fast non-sweep path
        syncOutlooks(ctx.db, connected, false);
        const fast = ctx.db.stationOutlook.characterId.find(
          visitor.id,
        )?.outlookJson;
        // Full sweep path
        syncOutlooks(ctx.db, connected, true);
        const full = ctx.db.stationOutlook.characterId.find(
          visitor.id,
        )?.outlookJson;
        expect(fast).toBe(full);
      });
    };
    checkParity(8.0, false);
    checkParity(7.8, false);
    checkParity(5.5, false);
    checkParity(5.3, false);
    checkParity(5.3, true);
    checkParity(5.3, false);
    checkParity(8.0, false);
  });

  test("syncShipPlacesWithMotions skips spaceContacts.iter on quiet steps and recovers on deletion", () => {
    const { world, harness, operatorAuth, players } = setupKeystoneCrowd(2);
    world.stepWorldTicks(2);
    const connected = players.map((p) => harness.db.character.id.find(p.id)!);

    let iters = 0;
    harness.withReducerTx(operatorAuth, (ctx) => {
      const wrappedContacts = Object.create(ctx.db.spaceContacts, {
        iter: {
          value: () => {
            iters++;
            return ctx.db.spaceContacts.iter();
          },
        },
      });
      const observedDb = Object.create(ctx.db, {
        spaceContacts: { value: wrappedContacts },
      }) as typeof ctx.db;
      // Prime remembered observers on sweep
      syncShipPlacesWithMotions(observedDb, connected, false, true);
      iters = 0;
      // Quiet non-sweep step skips spaceContacts.iter completely
      const res = syncShipPlacesWithMotions(
        observedDb,
        connected,
        false,
        false,
      );
      expect(res.changed).toBe(false);
      expect(iters).toBe(0);
      // Deleting a row drops count, forcing fallback recomputation
      observedDb.spaceContacts.observerId.delete(players[0]!.id);
      const res2 = syncShipPlacesWithMotions(
        observedDb,
        connected,
        false,
        false,
      );
      expect(res2.changed).toBe(true);
      expect(
        observedDb.spaceContacts.observerId.find(players[0]!.id),
      ).toBeTruthy();
    });
  });

  test("checkStationSights spreads checks over 20 steps with tick and runs all without tick", () => {
    const { harness, operatorAuth, players } = setupKeystoneCrowd(4);
    // Corrupt one visitor's stationSight directly (simulating SQL edit)
    harness.withReducerTx(operatorAuth, (ctx) => {
      const target = players[2]!.id;
      const old = ctx.db.stationSight.characterId.find(target)!;
      ctx.db.stationSight.characterId.update({
        ...old,
        roomsJson: '["stale"]',
      });
      for (let tick = 0; tick < 20; tick++) checkStationSights(ctx.db, tick);
      expect(ctx.db.stationSight.characterId.find(target)?.roomsJson).not.toBe(
        '["stale"]',
      );
      // Immediate full check when tick is omitted
      const old2 = ctx.db.stationSight.characterId.find(target)!;
      ctx.db.stationSight.characterId.update({
        ...old2,
        roomsJson: '["stale"]',
      });
      checkStationSights(ctx.db);
      expect(ctx.db.stationSight.characterId.find(target)?.roomsJson).not.toBe(
        '["stale"]',
      );
    });
  });

  test("stationStaff caches within a world step and keeps per-owner finds outside steps", () => {
    const { harness, operatorAuth, players } = setupKeystoneCrowd(2);
    let finds = 0;
    harness.withReducerTx(operatorAuth, (ctx) => {
      const observedDb = Object.create(ctx.db, {
        stationTester: {
          value: Object.create(ctx.db.stationTester, {
            owner: {
              value: Object.create(ctx.db.stationTester.owner, {
                find: {
                  value: (
                    owner: Parameters<
                      typeof ctx.db.stationTester.owner.find
                    >[0],
                  ) => {
                    finds++;
                    return ctx.db.stationTester.owner.find(owner);
                  },
                },
              }),
            },
          }),
        },
      }) as typeof ctx.db;
      rememberingRows(observedDb, () => {
        for (const p of players) {
          expect(stationStaff(observedDb, p.session.identity)).toBe(false);
          expect(stationStaff(observedDb, p.session.identity)).toBe(false);
        }
      });
      expect(finds).toBe(0);
      // Outside a world step (as in views), uses per-owner find directly
      expect(stationStaff(observedDb, players[0]!.session.identity)).toBe(
        false,
      );
      expect(finds).toBe(1);
    });
  });

  test("isWatchedDb stays true through rememberingTables wrapper", () => {
    const { harness, operatorAuth } = setupKeystoneCrowd(1);
    expect(isWatchedDb({})).toBe(false);
    harness.withReducerTx(operatorAuth, (ctx) => {
      const watched = watchedDb(ctx.db);
      expect(isWatchedDb(watched)).toBe(true);
      const wrappedCtx = { db: watched };
      rememberingTables(wrappedCtx, () => {
        expect(isWatchedDb(wrappedCtx.db)).toBe(true);
      });
    });
  });

  test("expireSessions skips quiet authSession scans and expires at exact deadline", () => {
    const { harness, operatorAuth, players } = setupKeystoneCrowd(2);
    harness.withReducerTx(operatorAuth, (ctx) => {
      const session = [...ctx.db.authSession.iter()][0]!;
      let iters = 0;
      const spiedAuth = Object.create(ctx.db.authSession, {
        iter: {
          value: () => {
            iters++;
            return ctx.db.authSession.iter();
          },
        },
      });
      const baseDb = Object.create(ctx.db, {
        authSession: { value: spiedAuth },
      }) as typeof ctx.db;
      const watched = watchedDb(baseDb);
      const stepCtx = {
        ...ctx,
        db: watched,
        timestamp: { microsSinceUnixEpoch: session.expiresMicros - 200_000n },
      } as typeof ctx;
      rememberingTables(stepCtx, () => {
        // First scan primes nextExpiry
        expireSessions(stepCtx);
        expect(iters).toBe(1);
        // Next step before expiry and within 1 s safety window skips iter()
        Object.assign(stepCtx, {
          timestamp: {
            microsSinceUnixEpoch: session.expiresMicros - 100_000n,
          },
        });
        expireSessions(stepCtx);
        expect(iters).toBe(1);
        // Exact deadline triggers scan and expires the session
        Object.assign(stepCtx, {
          timestamp: {
            microsSinceUnixEpoch: session.expiresMicros,
          },
        });
        expireSessions(stepCtx);
        expect(iters).toBe(2);
        expect(
          stepCtx.db.authSession.connectionId.find(session.connectionId),
        ).toBeFalsy();
      });
    });
    expect(players).toHaveLength(2);
  });

  test("rememberingTables caches inventoryContainerScope by_instance_deck tuple filter and invalidates on write", () => {
    const { harness, operatorAuth } = setupKeystoneCrowd(1);
    harness.withReducerTx(operatorAuth, (ctx) => {
      let filters = 0;
      const origScope = ctx.db.inventoryContainerScope;
      const spiedScope = Object.create(origScope, {
        by_instance_deck: {
          enumerable: true,
          value: Object.create(origScope.by_instance_deck, {
            filter: {
              value: (key: [string, string]) => {
                filters++;
                return origScope.by_instance_deck.filter(key);
              },
            },
          }),
        },
      });
      const stepCtx = {
        db: Object.create(ctx.db, {
          inventoryContainerScope: { value: spiedScope, enumerable: true },
        }) as typeof ctx.db,
      };
      rememberingTables(stepCtx, () => {
        const key: [string, string] = ["station-1", "deck-0"];
        const first = [
          ...stepCtx.db.inventoryContainerScope.by_instance_deck.filter(key),
        ];
        const second = [
          ...stepCtx.db.inventoryContainerScope.by_instance_deck.filter(key),
        ];
        expect(first).toEqual(second);
        expect(filters).toBe(1);
        stepCtx.db.inventoryContainerScope.insert({
          containerId: "perf-test-scope",
          rootContainerId: "perf-test-scope",
          revision: 1n,
          rootKind: "instance",
          rootCharacterId: "",
          instanceId: "station-1",
          deckId: "deck-0",
          placedObjectId: "locker:perf",
          instanceRevision: 1n,
          definitionRevision: "locker:v1",
          accessX: 0,
          accessY: 0,
          accessZ: 0,
          lifecycle: "active",
        });
        const third = [
          ...stepCtx.db.inventoryContainerScope.by_instance_deck.filter(key),
        ];
        expect(third.some((r) => r.containerId === "perf-test-scope")).toBe(
          true,
        );
        expect(filters).toBe(2);
      });
    });
  });
});
