import {
  roomActions as sharedActions,
  roomCrew as sharedCrewRows,
} from "./crew-passes";
import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { cameraEyes } from "@sidereal/sim/station-cameras";
import { stationStructure } from "@sidereal/sim/station-structure";
import { visibleStationRooms } from "@sidereal/sim/station-visibility";
import { saveCharacter, saveWalkStep } from "./character-place";
import {
  arriveFromRoster,
  operatorPlaceFactoryLine,
  operatorPlaceStation,
  operatorSetCrewPasses,
  claimInputControl,
  sayCrewReady,
  setIntent,
  roomActions,
  roomCrew,
  roomDrones,
  roomEffects,
  roomLooks,
} from "./index";
import { createWorldTestContext } from "./module-test-harness";
import {
  placeInStationRoom,
  placeOnStation,
  returnToShip,
} from "./station-plan-host";
import { changeSight } from "./station-sight-changes";
import { stationPlaceOf } from "./station-visit";
import {
  checkStationSights,
  syncStationSight,
  stationPersonRooms,
  stationRoomInView,
  stationRoomsOfPerson,
  stationRoomsToSend,
  stationRoomsInView,
} from "./station-ways";
import { showSoon } from "./combat-told";
import { stepCrewLooks } from "./crew-looks";
import { stepCrewReaders } from "./crew-readers";
import { answer, show } from "./view-scenario-test-support";

const stationId = "test-keystone",
  big = (_: string, value: unknown) =>
    typeof value === "bigint" ? `${value}n` : value;
function visitor() {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const alice = w.connectDevPlayer("station-walker");
  const { characterId } = w.enterPlayer(alice, "Alice");
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    operatorPlaceStation(ctx, {
      operationId: "place-keystone",
      stationId,
      planId: "keystone",
      planRevision: KEYSTONE_PLAN.revision,
      systemId: ctx.db.worldAdmission.characterId.find(characterId)!.systemId,
      name: "Keystone",
      factionId: "federation",
      stage: "public",
      x: 5000,
      y: 5000,
      heading: 0,
    });
    expect(placeInStationRoom(ctx, characterId, stationId, "general")).toBe(
      true,
    );
  });
  return {
    ...w,
    alice,
    characterId,
    view: () => w.harness.viewContext(alice.auth),
  };
}

test("a walk batch reads the open ways once, keeping sight exact for each position", () => {
  const { harness, operatorAuth, characterId } = visitor();
  harness.withReducerTx(operatorAuth, (ctx) => {
    const { db } = ctx;
    const scans = {
      stationDoorState: 0,
      stationBerthClaim: 0,
      stationHatch: 0,
    };
    const measured = Object.create(db);
    for (const name of Object.keys(scans) as (keyof typeof scans)[]) {
      const table = db[name];
      Object.defineProperty(measured, name, {
        value: Object.create(table, {
          by_station: {
            value: {
              filter(id: string) {
                scans[name]++;
                return table.by_station.filter(id);
              },
            },
          },
        }),
      });
    }
    // Sixty positions on both sides of the sliding door. The map lives only until the doors settle.
    const batch = (doors?: Map<string, ReadonlySet<string>>) => {
      const rows = [];
      for (let i = 0; i < 60; i++) {
        const actor = {
          ...db.character.id.find(characterId)!,
          localX: 134,
          localY: 53 + i / 4,
        };
        saveWalkStep(ctx, actor);
        syncStationSight(measured, actor, doors, true);
        rows.push(db.stationSight.characterId.find(characterId));
      }
      return rows;
    };
    const first = batch();
    expect(Object.values(scans)).toEqual([60, 60, 60]);
    expect(batch(new Map())).toEqual(first);
    expect(Object.values(scans)).toEqual([61, 61, 61]);
    changeSight(db, stationId, () =>
      db.stationDoorState.insert({
        id: stationId + "/atrium--lobby",
        stationId,
        wayId: "atrium--lobby",
        open: true,
        fromOpen: 0,
        sinceMicros: 0n,
        locked: false,
        refused: false,
        clearedMicros: 0n,
      }),
    );
    const open = batch(new Map());
    expect(Object.values(scans)).toEqual([62, 62, 62]);
    expect(open).not.toEqual(first);
    expect(open).toEqual(batch());
  });
});

test("Keystone room and sight match the exact position through a doorway and on a lift", () => {
  const { harness, operatorAuth, characterId } = visitor();
  harness.withReducerTx(operatorAuth, (ctx) => {
    const { db } = ctx;
    const check = () => {
      const place = stationPlaceOf(ctx, characterId)!;
      expect(stationRoomInView(ctx, place)).toBe(place.room);
      expect(stationRoomsToSend(ctx, place)).toEqual(
        stationRoomsInView(ctx, place),
      );
      expect(stationRoomsOfPerson(ctx, place, place)).toEqual(
        stationPersonRooms(ctx, place),
      );
    };
    const move = (localX: number, localY: number) => {
      saveCharacter(ctx, {
        ...db.character.id.find(characterId)!,
        localX,
        localY,
      });
      check();
    };
    // The middle of the sliding door between the lobby and the atrium.
    for (let i = 0; i <= 56; i++) move(134, 53 + i / 4);
    changeSight(db, stationId, () =>
      db.stationDoorState.insert({
        id: stationId + "/atrium--lobby",
        stationId,
        wayId: "atrium--lobby",
        open: true,
        fromOpen: 0,
        sinceMicros: 0n,
        locked: false,
        refused: false,
        clearedMicros: 0n,
      }),
    );
    check(); // The door opened without a step.
    for (let i = 0; i <= 56; i++) move(134, 67 - i / 4);
    const liftId = "l1-lift-2";
    db.stationVisit.characterId.update({
      ...db.stationVisit.characterId.find(characterId)!,
      linkId: liftId,
    });
    move(118, 92);
    expect(
      stationRoomsToSend(ctx, stationPlaceOf(ctx, characterId)!).size,
    ).toBe(0);
    const lifts = new Set([liftId]);
    changeSight(
      db,
      stationId,
      () =>
        db.stationLiftState.insert({
          id: stationId + "/" + liftId,
          stationId,
          liftId,
          phase: "open",
          sinceMicros: 0n,
          fromDeck: 2,
          toDeck: 2,
          goingUp: true,
          calls: 0,
        }),
      lifts,
    );
    check();
    expect(
      stationRoomsToSend(ctx, stationPlaceOf(ctx, characterId)!).size,
    ).toBeGreaterThan(0);
    move(118.25, 92);
    const lift = db.stationLiftState.id.find(stationId + "/" + liftId)!;
    changeSight(
      db,
      stationId,
      () =>
        db.stationLiftState.id.update({ ...lift, phase: "moving", toDeck: 3 }),
      lifts,
    );
    check();
  });
});

const views = [
  "visibleStationShops",
  "visibleShopShelves",
  "ownResaleOffers",
  "ownCargoResaleOffers",
  "ownBulkOffers",
  "visibleStationPurse",
  "visibleYardShips",
  "ownYardOffers",
  "visibleStationDeliveries",
  "visibleTradeNews",
  "visibleStationOrders",
  "visibleStationHauls",
  "visibleSecondHand",
  "ownHullPlans",
  "visibleStationDoors",
  "visibleStationLifts",
  "visibleStationGates",
  "visibleRackSlots",
  "visibleStationCargo",
  "visibleFactoryLines",
];

test("walking inside a shop or factory neither rewrites sight nor makes the views read the character", () => {
  const { harness, operatorAuth, characterId, view } = visitor();
  for (const room of ["general", "factory"]) {
    let writes = 0;
    harness.withReducerTx(operatorAuth, (ctx) => {
      if (room === "factory") {
        operatorPlaceFactoryLine(ctx, {
          operationId: "place-line",
          instanceId: stationId,
          designId: "keystone-iron",
        });
        expect(placeInStationRoom(ctx, characterId, stationId, room)).toBe(
          true,
        );
      }
      const sight = ctx.db.stationSight;
      const actor = ctx.db.character.id.find(characterId)!;
      const db = Object.create(ctx.db, {
        stationSight: {
          value: {
            ...sight,
            characterId: { ...sight.characterId, update: () => writes++ },
          },
        },
      });
      saveCharacter({ db }, { ...actor, localX: actor.localX + 0.01 });
    });
    expect(writes).toBe(0);
    expect(harness.db.stationSight.characterId.find(characterId)?.roomId).toBe(
      room,
    );
    const raw = view();
    let reads = 0;
    const watched = {
      ...raw,
      db: Object.create(raw.db, {
        character: {
          value: {
            ...raw.db.character,
            id: {
              find: (id: string) => {
                reads++;
                return raw.db.character.id.find(id);
              },
            },
          },
        },
      }),
    };
    const exact = {
      ...raw,
      db: Object.create(raw.db, { stationSight: { value: undefined } }),
    };
    for (const name of views) {
      const shown = show(name, watched);
      expect(shown, name).toMatch(/^\[/);
      expect(reads, name).toBe(0);
      expect(shown, name).toBe(show(name, exact));
    }
    expect(
      show(
        room === "general" ? "visibleStationShops" : "visibleFactoryLines",
        watched,
      ),
    ).not.toBe("[]");
  }
});

test("the world step fills a missing row and leaving the station removes it immediately", () => {
  const { harness, operatorAuth, characterId, stepWorldTicks } = visitor();
  const sight = () => harness.db.stationSight.characterId.find(characterId);
  harness.withReducerTx(operatorAuth, (ctx) => {
    ctx.db.stationSight.characterId.delete(characterId);
  });
  stepWorldTicks(1, 1_000_000n);
  expect(sight()?.roomId).toBe("general");
  harness.withReducerTx(operatorAuth, (ctx) => {
    expect(returnToShip(ctx, characterId)).toBe(true);
  });
  expect(sight()).toBeFalsy();
});

test("the shop listing and its item details leave and return together (#1786)", () => {
  const { harness, operatorAuth, characterId, view } = visitor();
  const itemId = "used-rifle";
  harness.withReducerTx(operatorAuth, ({ db }) => {
    db.stationSecondHand.insert({
      itemId,
      stationId,
      shopId: "weapons",
      definitionId: "rifle",
      soldMicros: 1n,
    });
    db.itemEffect.insert({ itemId, effectsJson: "[]", ruleRevision: 1 });
  });
  for (const room of ["guns", "general", "guns"]) {
    harness.withReducerTx(operatorAuth, (ctx) => {
      expect(placeInStationRoom(ctx, characterId, stationId, room)).toBe(true);
    });
    for (const name of ["visibleSecondHand", "ownItemEffects"])
      expect(show(name, view()).includes(itemId), name).toBe(room === "guns");
  }
});

test("beams, remains and cameras are told only from rooms in sight (#1786)", () => {
  const { harness, operatorAuth, characterId, view, ...w } = visitor();
  const bob = w.connectDevPlayer("station-far");
  const { characterId: other } = w.enterPlayer(bob, "Bob");
  const told = (name: string) => JSON.parse(show(name, view()));
  const [far, near] = harness.withReducerTx(operatorAuth, (ctx) => {
    const { db } = ctx,
      mine = stationPlaceOf(ctx, characterId)!,
      rooms = stationRoomsInView(ctx, mine),
      eyes = [...cameraEyes(mine.station).values()].filter(
        (c) => c.deck === mine.deck,
      ),
      two = [
        eyes.find((c) => !rooms.has(c.room))!,
        eyes.find((c) => rooms.has(c.room))!,
      ] as const;
    for (const { id: cameraId } of two)
      db.stationCameraWatch.insert({
        ...{ id: `${stationId}/${cameraId}`, stationId, cameraId },
        ...{ deck: mine.deck, characterId: other, seen: true },
        ...{ fromYaw: 0, goalYaw: 0, atMs: 0 },
      });
    db.inventoryItem.insert({
      grade: 1,
      ...{ id: "remains-item", characterId: "", containerId: "remains-box" },
      ...{ definitionId: "iron-ingot", x: 0, y: 0, rotated: false },
      ...{ quantity: 1, equipmentSlot: "" },
    });
    return two;
  });
  /** Bob holds a thing there, and somebody died beside them. */
  const both = (room: string) =>
    harness.withReducerTx(operatorAuth, (ctx) => {
      const { db } = ctx;
      expect(placeInStationRoom(ctx, other, stationId, room)).toBe(true);
      const { deckId, x, y } = stationPlaceOf(ctx, other)!,
        { owner } = db.character.id.find(other)!;
      db.tractorBeamLink.characterId.delete(other);
      db.tractorBeamLink.insert({
        ...{ characterId: other, owner, systemId: "sol", shipId: stationId },
        ...{ deckId: "", targetKind: "item", targetId: "thing" },
        ...{ holdX: x, holdY: y, holdZ: 0, holdRotation: 0 },
        ...{ active: true, revision: 1n, updatedMicros: 0n },
      });
      db.salvageContainer.id.delete("remains");
      db.salvageContainer.insert({
        ...{ id: "remains", kind: "corpse", sourceId: "x" },
        ...{ sourceName: "Eve's Corpse", systemId: "", shipId: stationId },
        ...{ deckId, x, y, cellX: 0n, cellY: 0n, containerId: "remains-box" },
        ...{ expiresMicros: 1n << 60n, revision: 1n, theme: "", debris: "" },
      });
    });
  const lists = ["visibleTractorBeamLinks", "visibleSalvageContainers"];
  both(far.room);
  expect(lists.map((name) => told(name).length)).toEqual([0, 0]);
  const tracking = (characterId: string) => {
    const raw = view(),
      visits = raw.db.stationVisit;
    let scans = 0;
    const ctx = {
      ...raw,
      db: Object.create(raw.db, {
        stationVisit: {
          value: Object.create(visits, {
            by_station: {
              value: {
                filter(id: string) {
                  scans++;
                  return visits.by_station.filter(id);
                },
              },
            },
          }),
        },
      }),
    };
    expect(JSON.parse(show("visibleWatchingCameras", ctx))).toMatchObject([
      { cameraId: near.id, characterId },
    ]);
    expect(scans).toBe(0);
  };
  tracking("");
  both("general");
  expect(lists.map((name) => told(name).length)).toEqual([1, 1]);
  tracking(other);
  const hangar = (hangarId: string) =>
    harness.withReducerTx(operatorAuth, ({ db }) => {
      const visits = db.stationVisit.characterId;
      visits.update({ ...visits.find(other)!, hangarId });
    });
  hangar("private-ship");
  tracking("");
  hangar("");
  tracking(other);
  both(far.room);
  tracking("");
});

/** `raw` with every exact position that a view reads counted. */
function countingPositions(
  raw: ReturnType<ReturnType<typeof visitor>["view"]>,
) {
  const read: string[] = [];
  const ctx = {
    ...raw,
    db: Object.create(raw.db, {
      character: {
        value: {
          ...raw.db.character,
          id: {
            find: (id: string) => {
              read.push(id);
              return raw.db.character.id.find(id);
            },
          },
        },
      },
    }),
  };
  return { read, ctx };
}
const crewViews = [
  "visibleCrewPresentation",
  "visibleCombatActions",
  "visibleActiveEffects",
  "visibleCrewStance",
  "visibleCrewWork",
  "visibleCrewCarry",
];

test("looks, actions and effects of people on a station are the same as from their exact places, without reading them (#1858)", () => {
  const w = visitor(),
    { harness, operatorAuth, characterId: alice, view } = w;
  const [bob, cat] = ["Bob", "Cat"].map(
    (name) => w.enterPlayer(w.connectDevPlayer(name), name).characterId,
  ) as [string, string];
  harness.withReducerTx(operatorAuth, (ctx) => {
    const place = (id: string, room: string) =>
      expect(placeInStationRoom(ctx, id, stationId, room)).toBe(true);
    place(alice, "lobby");
    place(bob, "lobby");
    place(cat, "factory");
    for (const id of [bob, cat]) {
      ctx.db.activeEffect.insert({
        id: `${id}|burning`,
        targetId: id,
        arenaId: "",
        effect: "burning",
        sourceId: "",
        weaponId: "",
        startedMicros: 1n,
        untilMicros: 2n,
        amount: 0,
        readyMicros: 0n,
        stepMicros: 0n,
      });
      ctx.db.crewStance.insert({
        characterId: id,
        shipId: stationId,
        crouched: true,
        vaultMicros: 0n,
        fromX: 0,
        fromY: 0,
        toX: 0,
        toY: 0,
        nearM: 0,
        farM: 0,
        heightM: 0,
        highNearM: 0,
        highFarM: 0,
        quick: false,
      });
      ctx.db.crewWork.insert({
        ...{ characterId: id, shipId: stationId, kind: "type" },
        ...{ x: 1, y: 2, heightM: 1, startedMicros: 1n },
        ...{ thing: "", passedMicros: 0n },
      });
      ctx.db.crewCarry.insert({
        ...{ characterId: id, shipId: stationId, kind: "item" },
        ...{ subjectId: id, look: "part.rcs.sm", grade: 1, quantity: 1 },
        ...{ massKg: 60, arms: 2, pace: 0.8, startedMicros: 1n },
      });
    }
  });
  const check = () => {
    const raw = view(),
      exact = {
        ...raw,
        db: Object.create(raw.db, {
          stationSight: { value: undefined },
          stationSeen: { value: undefined },
        }),
      };
    for (const name of [...crewViews, "currentInteriorCrew"]) {
      const { read, ctx } = countingPositions(raw);
      // What others look at changes at many of their steps, where they are seen at few.
      const looks = new Set<string>(),
        db = Object.create(ctx.db, {
          stationSight: {
            value: {
              ...raw.db.stationSight,
              characterId: {
                find: (id: string) => {
                  looks.add(id);
                  return raw.db.stationSight.characterId.find(id);
                },
              },
            },
          },
        });
      expect(answer(name, { ...ctx, db }), name).toBe(answer(name, exact));
      expect([...looks].filter((id) => id !== alice)).toEqual([]);
      if (name !== "currentInteriorCrew") expect(read, name).toEqual([]);
    }
    return show("visibleCrewPresentation", raw);
  };
  const walk = (id: string, localX: number, localY: number) =>
    harness.withReducerTx(operatorAuth, (ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(id)!,
        localX,
        localY,
      }),
    );
  expect(check()).toContain(bob);
  expect(check()).not.toContain(cat);
  expect(show("visibleActiveEffects", view())).toContain(bob);
  expect(show("visibleCrewWork", view())).toContain(bob);
  expect(show("visibleCrewWork", view())).not.toContain(cat);
  expect(show("visibleCrewCarry", view())).toContain(bob);
  expect(show("visibleCrewCarry", view())).not.toContain(cat);

  // Bob walks through the door to the atrium, first shut and then open, and is seen or not.
  const seen: boolean[] = [];
  for (const open of [false, true]) {
    harness.withReducerTx(operatorAuth, (ctx) => {
      const id = stationId + "/atrium--lobby";
      if (open)
        ctx.db.stationDoorState.insert({
          id,
          stationId,
          wayId: "atrium--lobby",
          open: true,
          fromOpen: 0,
          sinceMicros: 0n,
          locked: false,
          refused: false,
          clearedMicros: 0n,
        });
      checkStationSights(ctx.db);
    });
    for (let y = 53; y <= 67; y += 0.5) {
      walk(bob, 134, y);
      seen.push(check().includes(bob));
    }
  }
  expect(new Set(seen).size).toBe(2);
});

test("a remembered place of somebody else counts only for the deck, lift and plan it was made for", () => {
  const w = visitor(),
    { harness, operatorAuth, view } = w;
  const { characterId: bob } = w.enterPlayer(w.connectDevPlayer("bob"), "Bob");
  const sees = () => show("visibleCrewPresentation", view()).includes(bob);
  harness.withReducerTx(operatorAuth, (ctx) => {
    placeInStationRoom(ctx, bob, stationId, "factory");
  });
  expect(sees()).toBe(false);
  // An old answer that says he is in Alice's room must not show him.
  harness.withReducerTx(operatorAuth, (ctx) => {
    const row = ctx.db.stationSight.characterId.find(bob)!;
    const stamp = JSON.parse(row.seenStamp) as unknown[];
    const lie = (seenStamp: string, deck = row.deck) =>
      ctx.db.stationSight.characterId.update({
        ...row,
        deck,
        seenStamp,
        seenRoomsJson: '["general"]',
      });
    const old = (at: number, value: unknown) =>
      JSON.stringify(stamp.map((v, i) => (i === at ? value : v)));
    for (const args of [
      [""],
      [old(1, -1)],
      [old(2, "l1-lift-2")],
      [row.seenStamp, row.deck + 1],
    ] as [string, number?][]) {
      lie(...args);
      const place = stationPlaceOf(ctx, bob)!;
      expect(stationRoomsOfPerson(ctx, place, place)).toEqual(
        stationPersonRooms(ctx, place),
      );
    }
  });
});

test("a change to a reader or a sight stamp revokes a warm pass in the same transaction", () => {
  const { harness, operatorAuth, view, characterId, stepWorldTicks } =
    visitor();
  stepWorldTicks(2);
  const pass = JSON.parse(show("ownCrewPass", view()))[0]!.pass as string;
  const read = () =>
    (
      roomCrew as unknown as (
        ctx: object,
        args: { pass: string },
      ) => { characterId: string }[]
    )({ db: harness.db }, { pass }).map((row) => row.characterId);
  const { db } = harness;
  const reader = db.crewReader.characterId.find(characterId)!;
  const seen = db.stationSeen.characterId.find(characterId)!;
  const visit = db.stationVisit.characterId.find(characterId)!;
  const body = db.characterPlace.id.find(characterId)!;
  const grant = db.gameReadAccess.owner.find(body.owner)!;
  const active = db.activeCharacterSession.owner.find(body.owner)!;
  expect(read()).toEqual([characterId]);
  expect(read()).toEqual([characterId]);
  harness.withReducerTx(operatorAuth, ({ db }) => {
    db.stationSeen.characterId.update({ ...seen, seenStamp: "previous-plan" });
  });
  expect(read()).toEqual([]);
  harness.withReducerTx(operatorAuth, ({ db }) => {
    db.stationSeen.characterId.update(seen);
  });
  expect(read()).toEqual([characterId]);
  harness.withReducerTx(operatorAuth, ({ db }) => {
    db.crewReader.characterId.delete(characterId);
  });
  expect(read()).toEqual([]);
  harness.withReducerTx(operatorAuth, ({ db }) => {
    db.crewReader.insert(reader);
  });
  expect(read()).toEqual([characterId]);
  // No intervening world step or call to renew the pass.
  for (const change of [
    (db: typeof harness.db, revoke: boolean) =>
      db.stationVisit.characterId.update(
        revoke ? { ...visit, visitId: "another-visit" } : visit,
      ),
    (db: typeof harness.db, revoke: boolean) =>
      db.characterPlace.id.update(
        revoke ? { ...body, connected: false } : body,
      ),
    (db: typeof harness.db, revoke: boolean) =>
      db.gameReadAccess.owner.update(
        revoke ? { ...grant, allowed: false } : grant,
      ),
    (db: typeof harness.db, revoke: boolean) =>
      db.activeCharacterSession.owner.update(
        revoke ? { ...active, characterId: "another-character" } : active,
      ),
  ]) {
    harness.withReducerTx(operatorAuth, ({ db }) => {
      change(db, true);
    });
    expect(read()).toEqual([]);
    harness.withReducerTx(operatorAuth, ({ db }) => {
      change(db, false);
    });
    expect(read()).toEqual([characterId]);
  }
});

test("one crew pass serves a room, revokes on exit and never reveals a closed lift or the room next door", () => {
  const w = visitor(),
    { harness, operatorAuth, characterId, view, alice } = w;
  const bob = w.connectDevPlayer("crew-near"),
    other = w.enterPlayer(bob, "Bob").characterId;
  w.stepWorldTicks(2);
  const pass = (ctx = view()) =>
    JSON.parse(show("ownCrewPass", ctx))[0]?.pass as string | undefined;
  const open = (pass: string) =>
    (
      roomCrew as unknown as (
        ctx: object,
        a: { pass: string },
      ) => { characterId: string }[]
    )({ db: harness.db }, { pass });
  const ids = (key: string) =>
    open(key)
      .map((r) => r.characterId)
      .sort();
  let turns = 0;
  const on = (enabled: boolean) =>
    harness.withReducerTx(operatorAuth, (ctx) =>
      operatorSetCrewPasses(ctx, {
        operationId: "switch-crew-" + ++turns,
        on: enabled,
      }),
    );
  const place = (room: string) =>
    harness.withReducerTx(operatorAuth, (ctx) =>
      expect(placeInStationRoom(ctx, other, stationId, room)).toBe(true),
    );
  place("general");
  // Without a word from the operator a world with a secret shares its rooms.
  expect(ids(pass()!)).toEqual([characterId, other].sort());
  on(false);
  expect(pass()).toBeUndefined();
  const before = JSON.parse(show("currentInteriorCrew", view()));
  on(true);
  const key = pass()!,
    bobs = () => pass(harness.viewContext(bob.auth))!,
    left = bobs();
  expect(JSON.parse(JSON.stringify(open(key)))).toEqual(before);
  expect(open(left)).toEqual(open(key));
  // A second game connection of the same owner cannot keep a lost connection's pass alive.
  const [session] = harness.db.authSession.by_owner.filter(bob.identity);
  const extra = { ...session!, connectionId: "another-station-session" };
  harness.withReducerTx(operatorAuth, ({ db }) => db.authSession.insert(extra));
  expect(open(left)).toHaveLength(2);
  for (const change of [{ owner: alice.identity }, { game: false }, null]) {
    harness.withReducerTx(operatorAuth, ({ db }) => {
      if (change)
        db.authSession.connectionId.update({ ...session!, ...change });
      else db.authSession.connectionId.delete(session!.connectionId);
    });
    expect(open(left)).toEqual([]);
    harness.withReducerTx(operatorAuth, ({ db }) => {
      if (change) db.authSession.connectionId.update(session!);
      else db.authSession.insert(session!);
    });
    expect(open(left)).toHaveLength(2);
  }
  harness.withReducerTx(operatorAuth, ({ db }) => {
    db.authSession.connectionId.delete(extra.connectionId);
  });
  expect(ids(key.replace("general", "atrium"))).toEqual([]);
  expect(JSON.parse(show("currentInteriorCrew", view()))).toEqual(before);
  harness.withReducerTx(alice.auth, (ctx) => sayCrewReady(ctx, { pass: key }));
  const watched = countingPositions(view());
  expect(show("currentInteriorCrew", watched.ctx)).toBe("[]");
  expect(pass(watched.ctx)).toBe(key);
  // Another door changes the outlook of this person, but not the pass of everybody in the room.
  const sameRoom = {
    ...watched.ctx,
    db: Object.create(watched.ctx.db, {
      stationSight: {
        get() {
          throw Error("The pass must not ask for the outlook");
        },
      },
    }),
  };
  expect(pass(sameRoom)).toBe(key);
  // A page from before the shared looks has said only the pass, and still gets every look itself.
  for (const name of crewViews) show(name, watched.ctx);
  expect(show("visibleCrewPresentation", watched.ctx)).toContain(other);
  expect(watched.read).toEqual([]);
  harness.withReducerTx(operatorAuth, (ctx) => {
    const body = ctx.db.character.id.find(other)!;
    saveCharacter(ctx, { ...body, localY: body.localY + 0.1 });
  });
  expect(pass()).toBe(key);
  expect(open(key)).not.toEqual(before);
  place("factory");
  expect(open(left)).toEqual([]);
  expect(ids(pass()!)).toEqual([characterId]);
  expect(show("currentInteriorCrew", view())).not.toContain(other);
  place("general");
  const again = bobs();
  harness.withReducerTx(operatorAuth, (ctx) => {
    const visit = ctx.db.stationVisit.characterId.find(other)!;
    ctx.db.stationVisit.characterId.update({
      ...visit,
      linkId: "l1-lift-2",
      deck: 2,
    });
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(other)!,
      localX: 118,
      localY: 92,
    });
  });
  expect(bobs()).toBeUndefined();
  expect(open(again)).toEqual([]);
  expect(ids(pass()!)).toEqual([characterId]);
  place("general");
  const together = pass()!;
  // The very same people and positions, but a different generation.
  harness.withReducerTx(operatorAuth, (ctx) => {
    const enabled = ctx.db.crewPassSwitch.id.find(0)!;
    ctx.db.crewPassSwitch.id.update({
      ...enabled,
      generation: "another-generation",
    });
  });
  expect(open(together)).toEqual([]);
  const fresh = pass()!,
    gone = bobs();
  expect(fresh).not.toBe(together);
  expect(ids(fresh)).toEqual([characterId, other].sort());
  w.disconnectPlayer(bob);
  expect(open(gone)).toEqual([]);
  expect(open(together)).toEqual([]);
  // They may have been in one group, which gets its next pass within a fifth of a second.
  w.stepWorldTicks(4);
  expect(ids(pass()!)).toEqual([characterId, other].sort());
  const last = pass()!;
  on(false);
  expect(open(last)).toEqual([]);
  expect(pass()).toBeUndefined();
  expect(show("currentInteriorCrew", view())).toContain(other);
});

test("whoever keeps coming and going makes only the passes of a few void (#1858)", () => {
  const w = visitor(),
    { harness, operatorAuth } = w;
  const people = [
    { auth: w.alice.auth, id: w.characterId },
    ...Array.from({ length: 11 }, (_, i) => {
      const session = w.connectDevPlayer("crowd-" + i);
      return {
        auth: session.auth,
        id: w.enterPlayer(session, "Person " + i).characterId,
      };
    }),
  ];
  const put = (id: string, room: string) =>
    harness.withReducerTx(operatorAuth, (ctx) =>
      expect(placeInStationRoom(ctx, id, stationId, room)).toBe(true),
    );
  // The first step makes the secret of the world.
  w.stepWorldTicks(1);
  for (const { id } of people) put(id, "atrium");
  // Whoever stays for half a minute belongs to those who stay.
  harness.withReducerTx(operatorAuth, (ctx) => {
    for (let second = 0; second < 32; second++) stepCrewReaders(ctx, true);
  });
  const passOf = ({ auth }: (typeof people)[number]) =>
    JSON.parse(show("ownCrewPass", harness.viewContext(auth)))[0]
      .pass as string;
  const roomRows = (person: (typeof people)[number], kept?: string) =>
      (
        roomCrew as unknown as (
          ctx: object,
          a: { pass: string },
        ) => { characterId: string }[]
      )({ db: harness.db }, { pass: kept ?? passOf(person) }),
    seenBy = (...a: Parameters<typeof roomRows>) =>
      roomRows(...a).map((row) => row.characterId);
  const before = people.map(passOf);
  for (const person of people) expect(seenBy(person)).toHaveLength(12);
  expect(new Set(before).size).toBe(1);
  put(people[0]!.id, "factory");
  // Their own old pass is dead at once, and nobody else's list shows them.
  expect(seenBy(people[0]!, before[0])).toEqual([]);
  const stay = people.slice(1);
  for (const person of stay)
    expect(seenBy(person).sort()).toEqual(stay.map(({ id }) => id).sort());
  const second = stay.map(passOf);
  expect(second).not.toContain(before[0]);
  // The next time it is somebody who comes and goes, and those who stay keep their pass.
  put(people[0]!.id, "atrium");
  expect(seenBy(people[0]!)).toHaveLength(12);
  put(people[0]!.id, "factory");
  expect(stay.map(passOf)).toEqual(second);
  // Ready for the shared list, somebody is told apart only of who is not in it.
  const mateOf = (p: (typeof people)[number]) =>
      stay.find((q) => q !== p && passOf(q) === passOf(p)),
    reader = stay.find(mateOf)!,
    other = stay.find((p) => p !== reader)!,
    pass = passOf(reader);
  harness.withReducerTx(reader.auth, (ctx) => sayCrewReady(ctx, { pass }));
  expect(show("currentInteriorCrew", harness.viewContext(reader.auth))).toBe(
    "[]",
  );
  // Looks, last actions and effects come through the pass as well, and are the same rows (#2544).
  const lists = [
      ["visibleCrewPresentation", roomLooks],
      ["visibleCombatActions", roomActions],
      ["visibleActiveEffects", roomEffects],
    ] as const,
    watcher = () => harness.viewContext(reader.auth),
    sorted = (rows: object[]) => rows.map((r) => JSON.stringify(r, big)).sort(),
    shared = (view: unknown, key = pass) =>
      (
        view as (ctx: object, a: { pass: string }) => { characterId?: string }[]
      )({ db: harness.db }, { pass: key }).filter(
        (row) => row.characterId !== reader.id,
      );
  harness.withReducerTx(operatorAuth, (ctx) => {
    ctx.db.activeEffect.insert({
      ...{ id: "shield", targetId: reader.id, arenaId: "", effect: "shield" },
      ...{ sourceId: "", weaponId: "", startedMicros: 1n, untilMicros: 2n },
      ...{ amount: 7, readyMicros: 0n, stepMicros: 0n },
    });
    ctx.db.activeEffect.insert({
      ...{ id: "fire", targetId: other.id, arenaId: "", effect: "burning" },
      ...{ sourceId: "", weaponId: "", startedMicros: 1n, untilMicros: 2n },
      ...{ amount: 0, readyMicros: 0n, stepMicros: 0n },
    });
  });
  const alone = lists.map(([name]) => JSON.parse(show(name, watcher())));
  expect(alone[0]).toHaveLength(stay.length - 1);
  expect(alone[2]).toHaveLength(2);
  harness.withReducerTx(reader.auth, (ctx) =>
    sayCrewReady(ctx, { pass: "all " + pass }),
  );
  expect(sorted(shared(roomLooks))).toEqual(sorted(alone[0]));
  // What is left of a shield is only for its owner, who still gets it apart.
  const own = JSON.parse(show("visibleActiveEffects", watcher()));
  expect(own).toHaveLength(1);
  expect(own[0]).toMatchObject({ targetId: reader.id, shieldLeft: 7 });
  expect(
    shared(roomEffects).map(
      (row) => (row as { shieldLeft?: number }).shieldLeft,
    ),
  ).toEqual([0, 0]);
  expect(show("visibleCrewPresentation", watcher())).toBe("[]");
  expect(show("currentInteriorCrew", watcher())).toBe("[]");
  for (const [, view] of lists) expect(shared(view, before[0])).toEqual([]);
  // An aim and a change of clothes come to others with the steps of the world, not each by itself.
  const steps = (ctx: Parameters<typeof stepCrewLooks>[0]) => {
    for (let step = 0; step < 4; step++) stepCrewLooks(ctx);
  };
  harness.withReducerTx(operatorAuth, steps);
  // No one has fired. The shared action view should only probe the sparse
  // action tables, even though the whole room now has finished looks.
  const reads = { crewLook: 0, stationVisit: 0 };
  const counted = (name: keyof typeof reads) => {
    const table = harness.db[name];
    return Object.create(table, {
      characterId: {
        value: {
          find(id: string) {
            reads[name]++;
            return table.characterId.find(id);
          },
        },
      },
    });
  };
  const quiet = Object.create(harness.db, {
    crewLook: { value: counted("crewLook") },
    stationVisit: { value: counted("stationVisit") },
  });
  // Pass validation itself must still consult the group members' visits.
  expect(sharedCrewRows({ db: quiet }, { pass })).toHaveLength(stay.length);
  const membershipReads = reads.stationVisit;
  reads.stationVisit = 0;
  expect(sharedActions({ db: quiet }, { pass })).toEqual([]);
  expect(reads).toEqual({ crewLook: 0, stationVisit: membershipReads });
  const looks = () =>
      shared(roomLooks).find((row) => row.characterId === other.id) as {
        aimActive: boolean;
        equipmentJson: string;
      },
    look = looks();
  harness.withReducerTx(operatorAuth, (ctx) => {
    const base = { characterId: other.id, updatedMicros: 0n, updatedStep: 0 };
    ctx.db.combatAim.insert({
      ...{ ...base, active: true, angle: 1, weaponDrawn: true },
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    showSoon(other.id);
  });
  expect(looks()).toEqual(look);
  harness.withReducerTx(operatorAuth, stepCrewLooks);
  expect(looks().aimActive).toBe(true);
  harness.withReducerTx(operatorAuth, (ctx) => {
    const aim = ctx.db.combatAim.characterId.find(other.id)!;
    ctx.db.combatAim.characterId.update({ ...aim, active: false });
    showSoon(other.id);
    stepCrewLooks(ctx);
  });
  expect(looks()).toMatchObject({
    aimActive: false,
    aimAngle: 0,
    weaponDrawn: true,
  });
  harness.withReducerTx(operatorAuth, (ctx) => {
    ctx.db.combatAim.characterId.delete(other.id);
    for (const item of [...ctx.db.inventoryItem.by_character.filter(other.id)])
      if (item.equipmentSlot === "boots")
        ctx.db.inventoryItem.id.update({ ...item, equipmentSlot: "" });
    // Nobody has said that something is new.
    steps(ctx);
  });
  expect(looks().aimActive).toBe(false);
  expect(look.equipmentJson).toContain("boots");
  expect(looks().equipmentJson).not.toContain("boots");
  // A room that all readers of the pass see comes through it as well, with its guards.
  put(people[0]!.id, "arrivals");
  w.stepWorldTicks(60);
  expect(seenBy(reader)).toContain(people[0]!.id);
  expect(show("currentInteriorCrew", watcher())).toBe("[]");
  expect(show("visibleDrones", watcher())).toBe("[]");
  harness.withReducerTx(reader.auth, (ctx) => sayCrewReady(ctx, { pass: "" }));
  const guards = JSON.parse(show("visibleDrones", watcher()));
  expect(guards.length).toBeGreaterThan(0);
  expect(sorted(shared(roomDrones))).toEqual(sorted(guards));
  harness.withReducerTx(reader.auth, (ctx) =>
    sayCrewReady(ctx, { pass: "all " + pass }),
  );
  // One of them steps to where that room is out of sight: the list of all is without it at once, the
  // others are told of it apart, and nobody has to ask for a new pass.
  const mate = mateOf(reader)!,
    station = stationStructure("keystone", KEYSTONE_PLAN.revision)!,
    stand = (id: string, x: number, y: number) =>
      harness.withReducerTx(operatorAuth, (ctx) =>
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(id)!,
          ...{ localX: x, localY: y },
        }),
      ),
    blind = Array.from(
      { length: 1440 },
      (_, i) => [116.5 + (i % 36), 60.5 + Math.floor(i / 36)] as const,
    ).find(
      ([x, y]) =>
        !visibleStationRooms(station, 2, x, y, new Set(), 3).has("arrivals"),
    )!;
  stand(mate.id, ...blind);
  expect(passOf(reader)).toBe(pass);
  expect(seenBy(reader)).not.toContain(people[0]!.id);
  expect(show("currentInteriorCrew", watcher())).toContain(people[0]!.id);
  expect(
    show("currentInteriorCrew", harness.viewContext(mate.auth)),
  ).not.toContain(people[0]!.id);
  put(people[0]!.id, "factory");
  // Whoever comes joins a group and makes no pass void.
  const kept = stay.map(passOf);
  put(people[0]!.id, "atrium");
  expect(stay.map(passOf)).toEqual(kept);
  expect(shared(roomLooks).map((row) => row.characterId)).toContain(
    people[0]!.id,
  );
  // But they are a reader now: when they go, the pass goes.
  const joined = passOf(people[0]!);
  put(people[0]!.id, "factory");
  expect(shared(roomLooks, joined)).toEqual([]);
  const latest = passOf(reader);
  harness.withReducerTx(reader.auth, (ctx) =>
    sayCrewReady(ctx, { pass: "all " + latest }),
  );
  // A turn between two steps of the world moves the walker at once, and the lists with the next step.
  const walker = other,
    list = () => JSON.stringify(roomRows(reader)),
    send = (dx: number, sequence: bigint) =>
      harness.withReducerTx(walker.auth, (ctx) =>
        setIntent(ctx, {
          ...{ sequence, throttle: 0, turn: 0, dx, dy: 0, sprint: false },
        }),
      );
  harness.withReducerTx(walker.auth, (ctx) => claimInputControl(ctx, {}));
  send(1, 1n);
  w.stepWorldTicks(1);
  const at = () => harness.db.character.id.find(walker.id)!.localX,
    from = at(),
    told = list();
  expect(told).toContain(String(from));
  w.advanceMicros(60_000n);
  send(-1, 2n);
  expect(at()).not.toBe(from);
  expect(list()).toBe(told);
  w.stepWorldTicks(1);
  expect(list()).toContain(String(at()));
  // Every row is what the full rule says of the same person.
  const raw = harness.viewContext(people[0]!.auth);
  put(people[0]!.id, "atrium");
  w.stepWorldTicks(1);
  expect(answer("currentInteriorCrew", raw)).toBe(
    answer("currentInteriorCrew", {
      ...raw,
      db: Object.create(raw.db, { crewSpotRoom: { value: undefined } }),
    }),
  );
});

test("a crowded arrival reads occupied points once and the next search sees the new arrival", () => {
  const w = visitor(),
    other = w.enterPlayer(w.connectDevPlayer("arrival"), "Bob").characterId;
  w.harness.withReducerTx(w.operatorAuth, (ctx) => {
    const { db } = ctx,
      first = db.character.id.find(w.characterId)!,
      visit = db.stationVisit.characterId.find(first.id)!;
    const at = { deck: visit.deck, x: first.localX, y: first.localY };
    let scans = 0;
    const testDb = Object.create(db, {
      stationVisit: {
        value: Object.create(db.stationVisit, {
          by_station: {
            value: {
              filter: (id: string) => {
                scans++;
                return db.stationVisit.by_station.filter(id);
              },
            },
          },
        }),
      },
    });
    const during = new Proxy(ctx, {
      get: (target, key) => (key === "db" ? testDb : Reflect.get(target, key)),
    });
    expect(placeOnStation(during, other, stationId, at)).toBe(true);
    expect(scans).toBe(1);
    const next = db.character.id.find(other)!;
    expect(
      Math.hypot(next.localX - at.x, next.localY - at.y),
    ).toBeGreaterThanOrEqual(0.8);
    expect(
      placeOnStation(ctx, first.id, stationId, {
        deck: visit.deck,
        x: next.localX,
        y: next.localY,
      }),
    ).toBe(true);
    const back = db.character.id.find(first.id)!;
    expect(
      Math.hypot(next.localX - back.localX, next.localY - back.localY),
    ).toBeGreaterThanOrEqual(0.8);
  });
});

test("a neighbour sees the same arrival through a room pass and loses it with sight", () => {
  const w = visitor(),
    { harness, operatorAuth, view } = w;
  const other = w.connectDevPlayer("crew-arrival");
  const { characterId } = w.enterPlayer(other, "Bob");
  w.stepWorldTicks(2);
  const place = (room: string) =>
    harness.withReducerTx(operatorAuth, (ctx) =>
      expect(placeInStationRoom(ctx, characterId, stationId, room)).toBe(true),
    );
  place("general");
  const pass = JSON.parse(show("ownCrewPass", view()))[0].pass;
  const shared = () =>
    (
      roomEffects as unknown as (
        ctx: object,
        args: { pass: string },
      ) => object[]
    )({ db: harness.db }, { pass });
  const personal = () => JSON.parse(show("visibleActiveEffects", view()));
  expect(personal()).toEqual([]);
  harness.withReducerTx(other.auth, (ctx) =>
    arriveFromRoster(ctx, { characterId }),
  );
  expect(personal()).toMatchObject([
    { targetId: characterId, effect: "arrival" },
  ]);
  expect(shared()).toMatchObject([
    { targetId: characterId, effect: "arrival" },
  ]);
  place("factory");
  expect(personal()).toEqual([]);
  expect(shared()).toEqual([]);
});
