import { expect, test } from "vitest";
import { giantWalls, inHeart } from "@sidereal/sim/giant-asteroid";
import { unpackCells } from "@sidereal/sim/rock-pieces";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  fieldRocksForShot,
  nearbyFieldRocksForMover,
  nearbyProceduralFieldRocks,
  pruneFieldRockStates,
} from "./asteroid-fields";
import { nearbyGiants, sightPastGiants } from "./giant-asteroids";
import { pilotedShip } from "./pilot-test-support";
import { hatchFreight } from "./giant-freight";
import { layCargo } from "./salvage";
import { stepGiants } from "./giant-contents";
import { TEST_HEART, TEST_SHELL } from "./giant-test-plan";
import * as worldModule from "./index";
import { stepRemains } from "./mining";
import { miner } from "./mining-test-field";
import { STANDS } from "./rock-pieces";

const ROCK = { x: 40, y: 40, radius: 6, seed: 3 };

test("walls stand where the plan has none, and the hollow begins behind the mouth", () => {
  const { n, radius, solid } = giantWalls(TEST_SHELL, TEST_HEART),
    /** Beside the grid there is open space. */
    there = (x: number, y: number) => {
      const [i, j] = [x, y].map((v) =>
        Math.floor(((v + radius) * n) / 2 / radius),
      ) as [number, number];
      return i < 0 || j < 0 || i >= n || j >= n ? 0 : solid[j * n + i];
    };
  // Nowhere narrower than on the plan.
  for (const { x, y, r } of [...TEST_SHELL.mouth, ...TEST_HEART.hollows[0]!])
    for (let a = 0; a < 6.3; a += 0.3)
      for (const far of [0, 0.5, 0.93])
        expect(
          there(x + r * far * Math.cos(a), y + r * far * Math.sin(a)),
        ).toBe(0);
  expect(there(0, 140)).toBe(1);
  expect(there(-110, -40)).toBe(1);
  expect(inHeart(TEST_SHELL, TEST_HEART, { x: 0, y: 30 })).toBe(true);
  expect(inHeart(TEST_SHELL, TEST_HEART, { x: 0, y: -150 })).toBe(false);
  expect(inHeart(TEST_SHELL, TEST_HEART, { x: 0, y: 160 })).toBe(false);
  // Without its heart it is a rock with a bay, which says nothing of the ways.
  const bay = giantWalls(TEST_SHELL);
  expect(bay.solid[Math.floor(n / 2) * n + Math.floor(n / 2)]).toBe(1);
});

function giant() {
  const m = miner(),
    { db, systemId, world } = m,
    place = { x: m.rock.x + 6_000, y: m.rock.y },
    args = {
      ...{ operationId: "place-giant-1", id: "test-lump", systemId, ...place },
      shellJson: JSON.stringify(TEST_SHELL),
      heartJson: JSON.stringify(TEST_HEART),
      contentsJson: JSON.stringify({
        rocks: [{ ...ROCK, ores: [{ materialId: "iron-ore", units: 120 }] }],
        derelict: {
          ...{ prefabId: "ind.m.mule-plan", name: "Old hauler" },
          ...{ x: -20, y: 30, heading: 1, broken: [], holes: [] },
        },
      }),
    },
    set = (change: Partial<typeof args> = {}) =>
      m.harness.withReducerTx(world.operatorAuth, (ctx) =>
        worldModule.operatorSetGiantAsteroid(ctx, { ...args, ...change }),
      ),
    /** From the middle of the asteroid. */
    at = (x: number, y: number) => ({ x: place.x + x, y: place.y + y }),
    put = (x: number, y: number) => {
      const to = at(x, y),
        cell = spatialCell(to);
      db.shipWorldMotion.shipId.update({
        ...db.shipWorldMotion.shipId.find(m.shipId)!,
        ...{ ...to, vx: 0, vy: 0 },
        ...{ cellX: BigInt(cell.cellX), cellY: BigInt(cell.cellY) },
      });
      db.shipVicinity.shipId.delete(m.shipId);
      db.shipCell.shipId.delete(m.shipId);
      for (const { observerId } of [...db.spaceContacts.iter()])
        db.spaceContacts.observerId.delete(observerId);
    };
  return { ...m, place, set, at, put, args };
}

test("its walls stop ships and shots, and the way in is open", () => {
  const { db, systemId, set, at } = giant();
  set();
  const [giants] = [[...db.giantAsteroidPlan.iter()]],
    n = giants[0]!.wallCells;
  expect(giants).toHaveLength(1);
  expect(
    unpackCells(giants[0]!.walls, { n, solid: new Uint8Array(n * n).fill(1) }),
  ).toEqual(giantWalls(TEST_SHELL, TEST_HEART).solid);
  const shot = (from: [number, number], to: [number, number]) =>
      fieldRocksForShot(db, systemId, at(...from), at(...to)),
    mover = (from: [number, number], to: [number, number]) =>
      nearbyFieldRocksForMover(db, systemId, {
        ...{ id: "ship", ...at(...from), boundRadius: 10 },
        ...{ nextX: at(...to).x, nextY: at(...to).y },
      });
  expect(shot([0, -300], [0, 20])).toEqual([]);
  expect(shot([-300, 0], [0, 0])).toHaveLength(1);
  expect(mover([0, -120], [0, -100])).toEqual([]);
  expect(mover([-190, 0], [-170, 0])).toHaveLength(1);
});

test("what is inside is told only to those who are inside or look in", () => {
  const { db, systemId, set, at, put, shipId, ...m } = giant();
  set();
  const [row] = [...db.giantAsteroidPlan.iter()],
    wreck = row!.derelictId,
    told = () => {
      const view = m.view();
      return {
        giants: [...worldModule.nearbyGiantAsteroids(view)],
        ships: [...worldModule.visibleShipMotion(view)].map((s) => s.shipId),
        rocks: [...worldModule.nearbyFieldAsteroids(view)].filter(({ id }) =>
          id.startsWith("in:"),
        ),
      };
    };
  expect(db.ship.id.find(wreck)).toBeTruthy();
  // Behind it: a rock like any other, though the hall is less than 400 m away.
  put(0, 220);
  let now = told();
  expect(now.giants).toHaveLength(1);
  expect(now.giants[0]!.heartJson).toBe("");
  expect(JSON.stringify(now.giants)).not.toContain("iron");
  expect(now.ships).not.toContain(wreck);
  expect(now.rocks).toEqual([]);
  // Before the entrance one looks in.
  put(0, -260);
  now = told();
  expect(now.giants[0]!.heartJson).toBe(JSON.stringify(TEST_HEART));
  expect(now.ships).toContain(wreck);
  expect(now.rocks).toHaveLength(1);
  put(0, 20);
  now = told();
  expect(now.giants[0]!.heartJson).not.toBe("");
  // And not the amounts, which only the lasers find out.
  expect(JSON.stringify(now.giants)).not.toContain("120");
  expect(now.ships).toContain(wreck);
  put(0, 2_000);
  expect(told().giants).toEqual([]);
  expect(told().rocks).toEqual([]);
  expect(told().ships).not.toContain(wreck);
  expect(nearbyGiants(db, systemId, at(0, 2_000))).toEqual([]);

  // From inside one does not see through the rock either.
  const past = sightPastGiants(db, systemId, () => at(0, 30))!;
  expect(past(at(0, 250))).toBe(false);
  expect(past(at(0, -260))).toBe(true);
  expect(past(at(20, 40))).toBe(true);
  // A scanner reaches farther than the eye, but not through rock.
  const scans = (x: number, y: number) =>
    sightPastGiants(db, systemId, () => at(x, y), true)!;
  expect(scans(0, 3_000)(at(0, 30))).toBe(false);
  expect(scans(0, 30)(at(0, 3_000))).toBe(false);
  expect(scans(0, 3_000)(at(900, 3_000))).toBe(true);
});

test.each(["fields", "empty", "unsaved"])(
  "the pilot can cut ore in a giant (chart %s)",
  (chart) => {
    const { db, systemId, set, at, put, mine, view, world } = giant();
    set();
    if (chart === "unsaved") db.systemMapDefinition.id.delete(systemId);
    if (chart === "empty") {
      const map = db.systemMapDefinition.id.find(systemId)!;
      db.systemMapDefinition.id.update({
        ...map,
        revision: map.revision + 1n,
        documentJson: JSON.stringify({
          ...JSON.parse(map.documentJson),
          fields: [],
        }),
      });
    }
    const rock = [...db.asteroidRockPiece.iter()][0]!;
    put(0, 220);
    expect(
      [...worldModule.nearbyFieldAsteroids(view())].some(
        (r) => r.id === rock.id,
      ),
    ).toBe(false);
    put(0, 17);
    expect(
      [...worldModule.nearbyFieldAsteroids(view())].some(
        (r) => r.id === rock.id,
      ),
    ).toBe(true);
    mine(rock.id);
    expect(
      [...db.shipMiningBeam.iter()].some((b) => b.rockId === rock.id),
    ).toBe(true);
    expect(
      fieldRocksForShot(db, systemId, at(10, 40), at(50, 40)).some(
        (hit) => hit.id === rock.id,
      ),
    ).toBe(true);
    world.stepWorldTicks(45);
    expect(db.asteroidRockPiece.id.find(rock.id)?.veinsJson).not.toBe(
      rock.veinsJson,
    );
  },
);

test("a rock in it stands until it is cut up, and comes back days later while nobody is inside", () => {
  const { db, systemId, set, at, world, harness } = giant();
  set();
  const rocks = () => [...db.asteroidRockPiece.iter()],
    [rock] = rocks();
  expect(rock!.expiresMicros).toBe(STANDS);
  expect(
    nearbyProceduralFieldRocks(db, systemId, at(0, 30), () => false).some(
      ({ id }) => id === rock!.id,
    ),
  ).toBe(true);
  // Neither the clean-up of cut pieces nor a saved map takes a whole one away.
  world.advanceMicros(6_000_000n);
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    stepRemains(ctx, systemId);
    pruneFieldRockStates(ctx.db, systemId, new Set());
  });
  expect(rocks()).toEqual([rock]);
  db.asteroidRockPiece.id.delete(rock!.id);
  const later = (micros: bigint) => {
    world.advanceMicros(micros);
    harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepGiants(ctx, systemId),
    );
  };
  later(6_000_000n);
  expect(rocks()).toEqual([]);
  later(2n * 24n * 3600n * 1_000_000n);
  expect(rocks()).toEqual([]);
  later(24n * 3600n * 1_000_000n);
  expect(rocks()).toHaveLength(1);
});

test("an operator puts it there only where there is room, and takes it away with all that lies in it", () => {
  const { db, set, put, shipId } = giant();
  put(0, 100);
  expect(() => set()).toThrow("is there");
  put(0, 3_000);
  set();
  const wreck = [...db.giantAsteroidPlan.iter()][0]!.derelictId;
  put(0, 20);
  const gone = { operationId: "remove-giant-1", shellJson: "", heartJson: "" };
  expect(() => set(gone)).toThrow(shipId);
  put(0, 3_000);
  set(gone);
  expect([...db.giantAsteroid.iter()]).toEqual([]);
  expect([...db.giantAsteroidPlan.iter()]).toEqual([]);
  expect([...db.asteroidRockPiece.iter()]).toEqual([]);
  expect(db.ship.id.find(wreck)).toBeFalsy();
});

test("a survey belongs to the observer and an inside order ends outside", () => {
  const w = pilotedShip("giant-flight", undefined, 5781),
    { db, shipId } = w,
    { x, y, systemId } = w.motion(),
    center = { x, y: y + 980 };
  const other = w.connectDevPlayer("giant-other");
  w.enterPlayer(other, "Other");
  w.operator((ctx) =>
    worldModule.operatorSetAreaPasses(ctx, {
      on: true,
      operationId: "passes-on",
    }),
  );
  w.operator((ctx) =>
    worldModule.operatorSetGiantAsteroid(ctx, {
      operationId: "place-round",
      id: "round",
      systemId,
      ...center,
      shellJson: JSON.stringify(TEST_SHELL),
      heartJson: JSON.stringify(TEST_HEART),
      contentsJson: "",
    }),
  );
  const marks = (who = w.pilot) => [
    ...worldModule.ownGiantDiscoveries(w.harness.viewContext(who.auth)),
  ];
  expect(marks()).toEqual([]);
  w.move({ x, y, heading: 0 });
  w.run(w.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      goalX: center.x,
      goalY: center.y,
      sequence: w.next(),
    }),
  );
  const order = () => db.shipAutopilot.shipId.find(shipId)!;
  expect(order()).toMatchObject({
    goalX: center.x,
    goalY: center.y,
    reason: "",
    stage: "Aligning",
  });
  w.stepWorldTicks(6);
  expect(order()).toMatchObject({
    goalX: center.x,
    goalY: center.y,
    reason: "",
  });
  for (let i = 0; i < 1800 && order().active; i++) w.stepWorldTicks();
  expect(order()).toMatchObject({
    active: false,
    reason: expect.stringContaining("outside the asteroid"),
  });
  expect(
    Math.hypot(w.motion().x - center.x, w.motion().y - center.y),
  ).toBeGreaterThan(192);
  w.move({ x, y });
  w.stepWorldTicks(2);
  expect(marks()).toMatchObject([center]);
  expect(marks(other)).toEqual([]);
  w.disconnectPlayer(w.pilot);
  expect(marks()).toEqual([]);
}, 60000);

test("placement with area passes moves one lost crate and undo returns only the remainder", () => {
  const { db, harness, world, systemId, set, args, auth, shipId, view } =
    giant();
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    worldModule.operatorSetAreaPasses(ctx, {
      on: true,
      operationId: "passes-on",
    });
    ctx.db.freighter.insert({
      shipId: "lost",
      stage: "beaten",
      deliveryId: "trip",
      stationId: "port",
      arrivesMicros: 0n,
      stageMicros: 0n,
      threatShipId: "",
      stuckMicros: 0n,
      aloneMicros: 0n,
    });
    layCargo(
      ctx,
      {
        shipId: "lost",
        systemId,
        name: "Freight",
        theme: "",
        x: 250,
        y: 150,
        besideM: 10,
      },
      ["iron-ore", "water-ice"].map((definitionId) => ({
        definitionId,
        quality: "common",
        count: 1,
      })),
    );
  });
  const [crate] = [...db.salvageContainer.iter()],
    contents = JSON.parse(args.contentsJson);
  const pile = () => db.salvageContainer.id.find(crate!.id)!;
  const items = () => [
    ...db.inventoryItem.by_container.filter(crate!.containerId),
  ];
  const [item, remaining] = items();
  expect(item).toBeDefined();
  contents.derelict.freight = {
    id: crate!.id,
    revision: String(crate!.revision),
  };
  set({ contentsJson: JSON.stringify(contents) });
  const wreck = db.giantAsteroidPlan.id.find(args.id)!.derelictId;
  expect(pile().shipId).toBe(wreck);
  expect(db.shipArea.shipId.find(wreck)).toBeFalsy();
  expect(items()).toEqual([item, remaining]);
  const actor = [...db.character.by_ship.filter(shipId)][0]!,
    characterId = actor.id,
    bag = [...db.inventoryContainer.by_character.filter(characterId)].find(
      (c) => c.kind === "grid" && c.carried && c.width >= 4,
    )!,
    { x, y } = hatchFreight(db, pile())!,
    { cellX, cellY } = spatialCell({ x, y });
  const seen = () =>
    [...worldModule.visibleSalvageItems(view())].map((i) => i.id);
  expect(seen()).toEqual([]);
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.constructionLocation.characterId.delete(characterId);
    ctx.db.evaBody.insert({
      ...{
        characterId,
        owner: actor.owner,
        systemId,
        cellX: BigInt(cellX),
        cellY: BigInt(cellY),
      },
      ...{ phase: "free", x: x + 12, y, vx: 0, vy: 0, heading: 0 },
      ...{
        anchorShipId: "",
        localX: 0,
        localY: 0,
        localHeading: 0,
        refShipId: shipId,
        refVx: 0,
        refVy: 0,
      },
      ...{
        forward: 0,
        strafe: 0,
        turn: 0,
        walking: false,
        exitShipId: shipId,
        visitId: "",
        deckId: "",
      },
      ...{ returnEndsMicros: 0n, serverTick: 0n, revision: 1n },
    });
  });
  expect(seen()).toEqual([]);
  db.evaBody.characterId.update({
    ...db.evaBody.characterId.find(characterId)!,
    x,
  });
  expect(seen()).toContain(item!.id);
  const take = {
    salvageId: crate!.id,
    itemId: item!.id,
    targetContainerId: bag.id,
    expectedRevision: pile().revision,
    operationId: "take-one",
  };
  for (let i = 0; i < 2; i++)
    harness.withReducerTx(auth, (ctx) =>
      worldModule.lootSalvageItem(ctx, take),
    );
  expect(seen()).toEqual([remaining!.id]);
  db.evaBody.characterId.delete(characterId);
  set({ operationId: "undo-round", shellJson: "", heartJson: "" });
  expect(pile()).toMatchObject({ shipId: "", x: crate!.x, y: crate!.y });
  expect(items()).toEqual([remaining]);
  expect(db.inventoryItem.id.find(item!.id)?.containerId).toBe(bag.id);
});
