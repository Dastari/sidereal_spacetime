import { describe, expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import { saveShipMotion } from "./ship-place";
import { watched } from "./view-scenario-test-support";

/**
 * Measure exact SpacetimeDB-level read dependencies and invalidation causality
 * for a 5-person Wren crew (1 host + 4 passengers) walking like cap23.
 */
describe("deck automatic doors and character_sight invalidation causality", () => {
  test("measures cross-crew characterSight reads, stale openDoors exact() fallbacks, and view invalidations on Wren", () => {
    const world = createWorldTestContext();
    const { harness } = world;
    const { db } = harness;
    world.configureStarterPrefab(FED_WREN_PIN);

    const host = world.connectDevPlayer("wren-host");
    const enteredHost = world.enterPlayer(host, "Host");
    const shipId = enteredHost.shipId;
    const hostCharId = enteredHost.characterId;

    const guests = [1, 2, 3, 4].map((n) => {
      const session = world.connectDevPlayer(`wren-guest-${n}`);
      const entered = world.enterPlayer(session, `Guest ${n}`);
      return { session, ...entered };
    });

    const allSessions = [
      { session: host, characterId: hostCharId, isHost: true },
      ...guests.map((g) => ({
        session: g.session,
        characterId: g.characterId,
        isHost: false,
      })),
    ];

    for (const p of allSessions) {
      harness.withReducerTx(p.session.auth, (ctx) => {
        worldModule.claimInputControl(ctx, {});
      });
    }
    world.stepWorldTicks(2);

    const berth = db.shipWorldMotion.shipId.find(shipId)!;
    const instance = db.constructionInstance.id.find(shipId)!;
    const flightBinding = db.constructionFlightBinding.shipId.find(shipId)!;

    // Board all 4 guests onto host's Wren.
    guests.forEach((g, idx) => {
      harness.withReducerTx(world.operatorAuth, (ctx) => {
        saveShipMotion(ctx.db, {
          ...ctx.db.shipWorldMotion.shipId.find(g.shipId)!,
          x: berth.x + 15 + idx * 5,
          y: berth.y + 15,
        });
      });
      harness.withReducerTx(host.auth, (ctx) => {
        worldModule.grantShipPassenger(ctx, {
          shipId,
          granteeId: g.characterId,
          expectedInstanceRevision: instance.revision,
          expectedFlightRevision: flightBinding.revision,
          durationSeconds: 3600,
          operationId: `grant-guest-${idx + 1}`,
        });
      });
      const grant = [
        ...db.constructionPassengerGrant.by_ship.filter(shipId),
      ].find((r) => r.granteeId === g.characterId)!;
      const loc = db.constructionLocation.characterId.find(g.characterId)!;
      const adm = db.worldAdmission.characterId.find(g.characterId)!;
      harness.withReducerTx(g.session.auth, (ctx) => {
        worldModule.boardShipPassenger(ctx, {
          grantId: grant.id,
          expectedGrantRevision: grant.revision,
          expectedVisitId: loc.visitId,
          expectedLocationRevision: loc.revision,
          expectedAdmissionRevision: adm.revision,
          operationId: `board-guest-${idx + 1}`,
        });
      });
    });

    world.stepWorldTicks(2);

    const sightIdsReadByGuestView = (
      viewFn: (ctx: any) => unknown,
      auth: typeof host.auth,
    ) => {
      const baseCtx = harness.viewContext(auth);
      const sightReads = new Set<string>();
      let realCharReads = 0;
      const realSight = baseCtx.db.characterSight;
      const tracked = watched(baseCtx, () => {
        realCharReads++;
      });
      const ctx = {
        ...tracked,
        db: Object.create(tracked.db, {
          characterSight: {
            value: {
              ...realSight,
              id: {
                find: (id: string) => {
                  sightReads.add(id);
                  return realSight.id.find(id);
                },
              },
            },
          },
        }),
      };
      const out = viewFn(ctx);
      return { sightReads, realCharReads, out };
    };

    const seq = new Map<string, bigint>();
    const sendWalk = (
      p: (typeof allSessions)[number],
      dx: number,
      dy: number,
    ) => {
      const next = (seq.get(p.characterId) ?? 0n) + 1n;
      seq.set(p.characterId, next);
      harness.withReducerTx(p.session.auth, (ctx) => {
        worldModule.setIntent(ctx, {
          sequence: next,
          throttle: 0,
          turn: 0,
          dx,
          dy,
          sprint: false,
        });
      });
    };

    // Snapshot previous sight rows and positions to detect per-tick row writes
    const snapSight = () =>
      new Map(
        [...db.characterSight.iter()].map((r) => [r.id, JSON.stringify(r)]),
      );
    const snapChar = () =>
      new Map(
        [...db.character.iter()].map((r) => [
          r.id,
          `${r.localX}/${r.localY}/${r.sprinting}`,
        ]),
      );

    // Track simulated SpacetimeDB invalidations for guest ownInteriorVisibility and visibleShipLogic
    const VIEWS = [
      ["ownInteriorVisibility", worldModule.ownInteriorVisibility],
      ["visibleShipLogic", worldModule.visibleShipLogic],
      ["ownInteriorRooms", worldModule.ownInteriorRooms],
      ["ownShipAtmosphere", worldModule.ownShipAtmosphere],
      ["ownConstructionDoors", worldModule.ownConstructionDoors],
    ] as const;

    const lastDeps = new Map<
      string,
      { sightReads: Set<string>; readOwnChar: boolean; out: string }
    >();
    const stats = {
      sightInserts: 0,
      sightWritesTotal: 0,
      sightWritesNearOnly: 0,
      sightWritesRoomsOrVis: 0,
      guestViewInvalidations: 0,
      guestViewByOtherSight: 0,
      guestViewByOwnCharLeak: 0,
      guestViewByOwnSight: 0,
      guestViewExactFallbacks: 0,
      guestViewOutputChanges: 0,
      hostVisInvalidations: 0,
    };

    // Initial evaluation
    for (const g of guests) {
      for (const [name, fn] of VIEWS) {
        const res = sightIdsReadByGuestView(fn, g.session.auth);
        lastDeps.set(`${g.characterId}:${name}`, {
          sightReads: res.sightReads,
          readOwnChar: res.realCharReads > 0,
          out: JSON.stringify(res.out, (_, v) =>
            typeof v === "bigint" ? String(v) : v,
          ),
        });
      }
    }
    let hostSightRead = sightIdsReadByGuestView(
      worldModule.ownInteriorVisibility,
      host.auth,
    ).sightReads;

    // Run 10 seconds (200 ticks at 50 ms), sending cap23-style 5 Hz walking intents (dx = ±0.15 flipping every 2 s)
    for (let tick = 0; tick < 200; tick++) {
      if (tick % 4 === 0) {
        const intentTick = Math.floor(tick / 4);
        const dx = intentTick % 20 < 10 ? 0.15 : -0.15;
        for (const p of allSessions) sendWalk(p, dx, 0);
      }
      const beforeSight = snapSight();
      const beforeChar = snapChar();
      world.stepWorldTicks(1);
      const afterSight = snapSight();
      const afterChar = snapChar();

      const changedSights = new Set<string>();
      for (const [id, afterJson] of afterSight) {
        const beforeJson = beforeSight.get(id);
        if (beforeJson !== afterJson) {
          changedSights.add(id);
          stats.sightWritesTotal++;
          if (!beforeJson) {
            stats.sightInserts++;
          } else {
            const b = JSON.parse(beforeJson);
            const a = JSON.parse(afterJson);
            const onlyNear =
              b.roomsJson === a.roomsJson &&
              b.observerJson === a.observerJson &&
              b.openDoors === a.openDoors &&
              b.visibleRoomsJson === a.visibleRoomsJson &&
              b.visiblePortalsJson === a.visiblePortalsJson &&
              b.nearDoorsJson !== a.nearDoorsJson;
            if (onlyNear) stats.sightWritesNearOnly++;
            else stats.sightWritesRoomsOrVis++;
          }
        }
      }
      const changedChars = new Set<string>();
      for (const [id, afterVal] of afterChar) {
        if (beforeChar.get(id) !== afterVal) changedChars.add(id);
      }

      if ([...hostSightRead].some((id) => changedSights.has(id))) {
        stats.hostVisInvalidations++;
        hostSightRead = sightIdsReadByGuestView(
          worldModule.ownInteriorVisibility,
          host.auth,
        ).sightReads;
      }

      for (const g of guests) {
        for (const [name, fn] of VIEWS) {
          const key = `${g.characterId}:${name}`;
          const prev = lastDeps.get(key)!;
          const byOwnSight =
            prev.sightReads.has(g.characterId) &&
            changedSights.has(g.characterId);
          const byOtherSight = [...prev.sightReads].some(
            (id) => id !== g.characterId && changedSights.has(id),
          );
          const byOwnChar = prev.readOwnChar && changedChars.has(g.characterId);
          if (byOwnSight || byOtherSight || byOwnChar) {
            stats.guestViewInvalidations++;
            if (byOtherSight) stats.guestViewByOtherSight++;
            if (byOwnChar) stats.guestViewByOwnCharLeak++;
            if (byOwnSight) stats.guestViewByOwnSight++;
            const res = sightIdsReadByGuestView(fn, g.session.auth);
            if (res.realCharReads > 0) stats.guestViewExactFallbacks++;
            const nextOut = JSON.stringify(res.out, (_, v) =>
              typeof v === "bigint" ? String(v) : v,
            );
            if (nextOut !== prev.out) stats.guestViewOutputChanges++;
            lastDeps.set(key, {
              sightReads: res.sightReads,
              readOwnChar: res.realCharReads > 0,
              out: nextOut,
            });
          }
        }
      }
    }

    // Verify steady-state walking has zero spurious updates/invalidations.
    expect(stats.guestViewByOtherSight, JSON.stringify(stats)).toBe(0);
    expect(stats.guestViewExactFallbacks, JSON.stringify(stats)).toBe(0);
    expect(stats.guestViewByOwnCharLeak, JSON.stringify(stats)).toBe(0);
    expect(stats.sightWritesNearOnly, JSON.stringify(stats)).toBe(0);
    expect(stats.sightWritesRoomsOrVis, JSON.stringify(stats)).toBe(0);
    expect(stats.guestViewInvalidations, JSON.stringify(stats)).toBe(0);
    expect(stats.hostVisInvalidations, JSON.stringify(stats)).toBe(
      stats.sightInserts,
    );
  });

  test("same-step automatic door opening/closing updates visitor sight without exact() fallback and fails closed on stale rows", () => {
    const world = createWorldTestContext();
    const { harness } = world;
    const { db } = harness;
    world.configureStarterPrefab(FED_WREN_PIN);

    const host = world.connectDevPlayer("door-host");
    const enteredHost = world.enterPlayer(host, "Door Host");
    const shipId = enteredHost.shipId;

    const guest1Session = world.connectDevPlayer("door-guest-1");
    const guest1 = world.enterPlayer(guest1Session, "Guest 1");
    const guest2Session = world.connectDevPlayer("door-guest-2");
    const guest2 = world.enterPlayer(guest2Session, "Guest 2");

    for (const s of [host, guest1Session, guest2Session]) {
      harness.withReducerTx(s.auth, (ctx) => {
        worldModule.claimInputControl(ctx, {});
      });
    }
    world.stepWorldTicks(2);

    const berth = db.shipWorldMotion.shipId.find(shipId)!;
    const instance = db.constructionInstance.id.find(shipId)!;
    const flightBinding = db.constructionFlightBinding.shipId.find(shipId)!;

    for (const [idx, g] of [
      { session: guest1Session, ...guest1 },
      { session: guest2Session, ...guest2 },
    ].entries()) {
      harness.withReducerTx(world.operatorAuth, (ctx) => {
        saveShipMotion(ctx.db, {
          ...ctx.db.shipWorldMotion.shipId.find(g.shipId)!,
          x: berth.x + 20 + idx * 5,
          y: berth.y + 20,
        });
      });
      harness.withReducerTx(host.auth, (ctx) => {
        worldModule.grantShipPassenger(ctx, {
          shipId,
          granteeId: g.characterId,
          expectedInstanceRevision: instance.revision,
          expectedFlightRevision: flightBinding.revision,
          durationSeconds: 3600,
          operationId: `door-grant-${idx + 1}`,
        });
      });
      const grant = [
        ...db.constructionPassengerGrant.by_ship.filter(shipId),
      ].find((r) => r.granteeId === g.characterId)!;
      const loc = db.constructionLocation.characterId.find(g.characterId)!;
      const adm = db.worldAdmission.characterId.find(g.characterId)!;
      harness.withReducerTx(g.session.auth, (ctx) => {
        worldModule.boardShipPassenger(ctx, {
          grantId: grant.id,
          expectedGrantRevision: grant.revision,
          expectedVisitId: loc.visitId,
          expectedLocationRevision: loc.revision,
          expectedAdmissionRevision: adm.revision,
          operationId: `door-board-${idx + 1}`,
        });
      });
    }

    const deckId = db.constructionLocation.characterId.find(
      guest1.characterId,
    )!.deckId;
    const idMap = JSON.parse(instance.idMapJson) as {
      rooms: { sourceId: string; instanceId: string }[];
      openings: { sourceId: string; instanceId: string }[];
    };
    const roomId = (source: string) =>
      idMap.rooms.find((r) => r.sourceId === source)!.instanceId;
    const openingId = (source: string) =>
      idMap.openings.find((o) => o.sourceId === source)!.instanceId;
    const engineRoomId = roomId("room-engine");
    const hallRoomId = roomId("room-hall");
    const engineDoorOpeningId = openingId("opening-d-engine");

    // Derive exact ship-local coordinates from Wren's prefab geometry.
    const wrenDoc = prefabById("fed.s.wren")!;
    const toShip = prefabToShipMetres(wrenDoc);
    const engineDoor = toShip([3, 3]); // d-engine centre ([3,2]..[3,4])
    const engineFar = toShip([1.1, 3]); // inside engine, 1.9 m aft of d-engine (> 1.7 m)
    const hallJustOutside = toShip([4.75, 3]); // inside hall, 1.75 m fore of d-engine (> 1.7 m)
    const hallNearDoor = toShip([3.8, 3]); // inside hall, 0.8 m fore of d-engine (< 1.7 m)
    const bridgeSpot = toShip([10.5, 3.5]); // inside bridge, far from d-engine
    const rawDx = engineDoor[0] - hallJustOutside[0];
    const rawDy = engineDoor[1] - hallJustOutside[1];
    const rawLen = Math.hypot(rawDx, rawDy);
    const dirX = rawDx / rawLen;
    const dirY = rawDy / rawLen;

    const place = (charId: string, point: readonly [number, number]) => {
      harness.withReducerTx(world.operatorAuth, (ctx) => {
        const row = ctx.db.character.id.find(charId)!;
        ctx.db.character.id.update({
          ...row,
          localX: point[0],
          localY: point[1],
        });
      });
    };
    place(enteredHost.characterId, bridgeSpot);
    place(guest1.characterId, engineFar);
    place(guest2.characterId, hallJustOutside);
    world.stepWorldTicks(1);

    const inspectGuest1 = () => {
      const baseCtx = harness.viewContext(guest1Session.auth);
      const sightReads = new Set<string>();
      let realCharReads = 0;
      const realSight = baseCtx.db.characterSight;
      const tracked = watched(baseCtx, () => {
        realCharReads++;
      });
      const ctx = {
        ...tracked,
        db: Object.create(tracked.db, {
          characterSight: {
            value: {
              ...realSight,
              id: {
                find: (id: string) => {
                  sightReads.add(id);
                  return realSight.id.find(id);
                },
              },
            },
          },
        }),
      };
      const rows = worldModule.ownInteriorVisibility(ctx);
      return {
        visibleRooms: JSON.parse(rows[0]!.visibleRoomIdsJson) as string[],
        sightReads,
        realCharReads,
      };
    };

    // Initially d-engine is shut: guest1 sees only engine, never reads guest2's sight or db.character.
    let state = inspectGuest1();
    expect(state.visibleRooms).toEqual([engineRoomId]);
    expect([...state.sightReads]).toEqual([guest1.characterId]);
    expect(state.realCharReads).toBe(0);

    // Guest2 walks toward d-engine into its 1.7 m radius during stepWorld.
    harness.withReducerTx(guest2Session.auth, (ctx) => {
      worldModule.setIntent(ctx, {
        sequence: 1n,
        throttle: 0,
        turn: 0,
        dx: dirX,
        dy: dirY,
        sprint: false,
      });
    });
    world.stepWorldTicks(1);

    // Same tick: d-engine opens immediately for guest1 with 0 db.character reads and 0 cross-crew sight reads.
    state = inspectGuest1();
    expect(state.visibleRooms).toContain(hallRoomId);
    expect([...state.sightReads]).toEqual([guest1.characterId]);
    expect(state.realCharReads).toBe(0);

    // Guest2 walks away from d-engine back out past 1.7 m during stepWorld.
    harness.withReducerTx(guest2Session.auth, (ctx) => {
      worldModule.setIntent(ctx, {
        sequence: 2n,
        throttle: 0,
        turn: 0,
        dx: -dirX,
        dy: -dirY,
        sprint: false,
      });
    });
    world.stepWorldTicks(2);

    // Same tick: d-engine closes immediately, room-hall is withheld again, still 0 exact() fallbacks.
    state = inspectGuest1();
    expect(state.visibleRooms).toEqual([engineRoomId]);
    expect([...state.sightReads]).toEqual([guest1.characterId]);
    expect(state.realCharReads).toBe(0);

    // Security / fail-closed: corrupted deckAutoDoors rows claiming d-engine is open never widen visibility.
    const saved = db.deckAutoDoors.id.find(deckId)!;
    for (const wrong of [
      { plan: "0/other" },
      { instanceId: "other-ship" },
      { membersJson: "wrong-member" },
    ]) {
      harness.withReducerTx(world.operatorAuth, (ctx) => {
        ctx.db.deckAutoDoors.id.update({
          ...saved,
          ...wrong,
          openDoorsJson: JSON.stringify([engineDoorOpeningId]),
        });
      });
      const res = inspectGuest1();
      expect(res.visibleRooms).toEqual([engineRoomId]);
    }
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.deckAutoDoors.id.update(saved);
    });

    // Missing deckAutoDoors row falls back to exact live visibility (still sees room-engine when closed,
    // and sees room-hall immediately if guest2 is moved near d-engine without deckAutoDoors).
    harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.deckAutoDoors.id.delete(deckId);
    });
    expect(inspectGuest1().visibleRooms).toEqual([engineRoomId]);
    place(guest2.characterId, hallNearDoor);
    expect(inspectGuest1().visibleRooms).toContain(hallRoomId);

    // Next stepWorld repopulates deckAutoDoors cleanly and restores 0-fallback steady state.
    world.stepWorldTicks(1);
    state = inspectGuest1();
    expect(state.visibleRooms).toContain(hallRoomId);
    expect([...state.sightReads]).toEqual([guest1.characterId]);
    expect(state.realCharReads).toBe(0);
  });
});
