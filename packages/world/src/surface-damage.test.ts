import { used } from "./yard-sale";
import { operateLock } from "./station-locks";
import { lockKey } from "./station-lock-rights";
import {
  editVessel,
  PLAYER_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { shipInBerth, rebuild } from "./ship-build";
import { stepHandRepairs } from "./hand-repair";
import { BinaryWriter } from "spacetimedb";
import { deriveInterior, prefabOrigin } from "@sidereal/content/ship-prefab";
import { STRUCTURE_MATERIALS } from "@sidereal/content/ship-materials";
import { RECOVERY } from "@sidereal/content/recycling";
import { afterEach, expect, test } from "vitest";
import { setEconomyFactors } from "@sidereal/content/economy-factors";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  compileDeckVisibilityGraph,
  computeInteriorVisibility,
} from "@sidereal/sim/interior-visibility";
import { deckVisibilityGraphFor } from "./interior-visibility";
import {
  prefabLayout,
  prefabToShipMetres,
} from "@sidereal/sim/prefab-construction";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { findVault } from "@sidereal/sim/cover";
import { sweepDeckCircle } from "@sidereal/sim/construction-collision";
import { constructionCollision } from "./construction-doors";
import {
  SHIP_WINDOW_SILL_M,
  WINDOW_SILL_M,
  openPartitions,
  surfaceRepairId,
} from "@sidereal/sim/surface-damage";
import { saveCharacter } from "./character-place";
import { resolveShotImpact, resolveStructureImpact } from "./combat-impact";
import { stationFrame, stationPlace } from "./station-visit";
import {
  compartmentGeometry,
  openAirLinks,
  shipAirLeaks,
} from "./compartment-pressure";
import { createWorldTestContext } from "./module-test-harness";
import { giveItems } from "./rules/quests";
import { shipPrefabBinding } from "./ship-logic";
import {
  CURRENT_SHIP_PINS,
  FED_WREN_PLAN_PIN,
  FED_WAYFARER_PLAN_PIN,
} from "./prefab-ship-pins";
import { stationWorld, table, STATION } from "./station-test-world";
import {
  EMPTY_BROKEN_SCREENS,
  GLASS_BROKEN,
  shipGlassLookup,
  stationGlassLookup,
} from "@sidereal/sim/breakable-glass";
import {
  batchHullHits,
  blastGlass,
  brokenScreensAt,
  cleanMarks,
  clearSurfaceDamage,
  projectSurface,
  deductBrokenGlass,
  deckHits,
  hullHit,
  stepSurfaceDamage,
  visibleSurfaceDamage,
  surfaceSteps,
  finishSurface,
} from "./surface-damage";
import { openGaps, surfaceDamageProjection } from "./surface-damage-tables";
import * as api from "./index";

const enable = () =>
  setEconomyFactors({ "setting:battle-marks:enabled": { price: 2 } });
afterEach(() => setEconomyFactors({}));

test("a ship window needs real glass and joins two rooms, never vacuum", () => {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  const session = world.connectDevPlayer("glass");
  const { shipId, characterId } = world.enterPlayer(session, "Engineer"),
    { harness } = world,
    { db } = harness;

  const binding = shipPrefabBinding(db, shipId)!,
    toShip = prefabToShipMetres(binding.doc);
  const deck = db.constructionLocation.characterId.find(characterId)!.deckId;
  const links = () =>
    openAirLinks(db, binding, compartmentGeometry(binding), []).length;
  const [localX, localY] = toShip([4.65, 1.5]);
  const run = (fn: Parameters<typeof harness.withReducerTx>[1]) =>
    harness.withReducerTx(session.auth, fn);
  run((ctx) =>
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX,
      localY,
    }),
  );

  const before = links();
  const shoot = () =>
    run((ctx) => {
      const actor = ctx.db.character.id.find(characterId)!;
      const hit = resolveStructureImpact(ctx, actor, Math.PI, 1.1, 0);
      expect(hit.kind).toBe("glass");
      enable();
      deckHits(ctx, actor, deck, "compact-pistol", [hit], 0, false);
    });
  enable();

  shoot();
  shoot();
  shoot();

  expect(openGaps(db, shipId)).toHaveLength(1);
  expect(links()).toBe(before + 1);
  expect(shipAirLeaks(db, shipId)).toBe(0);

  const row = [...db.surfaceDamage.iter()][0]!;
  const step = surfaceSteps(db, shipId, [0, 0])[0]!;
  expect(step.materialBill).toEqual({ glass: 1 });
  const targetId = surfaceRepairId(row.id, row.panes[0], true);
  const mend = () =>
    run((ctx) => api.startHandRepair(ctx, { targetId, withKits: true }));

  const gap = row.gaps[0];
  const [ox, oy] = prefabOrigin(binding.doc);
  const crate = {
    shipId,
    deckId: deck,
    id: "obstruction",
    x: ox + (gap.ay + gap.by) / 2 - 0.5,
    y: oy - (gap.ax + gap.bx) / 2 - 0.5,
    sizeClass: "cargo-crate-tall",
    quarterTurns: 0,
    baseZM: 0,
    label: "Box",
    revision: 1n,
    updatedMicros: 0n,
  };
  const standAt = (localX: number, localY: number) =>
    run((ctx) =>
      saveCharacter(ctx, {
        ...ctx.db.character.id.find(characterId)!,
        localX,
        localY,
      }),
    );
  standAt((gap.ax + gap.bx) / 2, (gap.ay + gap.by) / 2);
  expect(mend).toThrow(/in the way/);
  standAt(localX, localY);
  run((ctx) => ctx.db.shipCargoContainer.insert(crate));
  expect(mend).toThrow(/in the way/);
  run((ctx) => expect(finishSurface(ctx, shipId, targetId)).toBe(false));
  run((ctx) => ctx.db.shipCargoContainer.id.delete(crate.id));
  const glass = STRUCTURE_MATERIALS.window(1).glass;
  const back = { glass: glass + 2 };
  deductBrokenGlass(
    db,
    shipId,
    binding.doc,
    binding.doc,
    binding.catalog,
    back,
  );
  expect(back.glass).toBe(glass + 2);
  const after = {
    ...binding.doc,
    edges: binding.doc.edges.filter((e) => !gap.edgeId.startsWith(e.id)),
  };
  deductBrokenGlass(db, shipId, binding.doc, after, binding.catalog, back);
  expect(back.glass).toBe(2 + Math.floor(glass * RECOVERY.hull));
  expect(mend).toThrow(/glass/);

  run((ctx) => giveItems(ctx, characterId, [{ item: "glass", count: 1 }]));

  mend();
  run((ctx) => ctx.db.shipCargoContainer.insert(crate));
  world.advanceMicros(60000000n);
  world.stepWorldTicks();
  expect(openGaps(db, shipId)).toHaveLength(1);
  expect(db.handRepairEnd.characterId.find(characterId)?.outcome).toBe(
    "blocked",
  );
  expect(
    [...db.inventoryItem.by_character.filter(characterId)].some(
      (i) => i.definitionId === "glass",
    ),
  ).toBe(true);
  run((ctx) => ctx.db.shipCargoContainer.id.delete(crate.id));
  mend();
  world.advanceMicros(60000000n);

  world.stepWorldTicks();

  expect(openGaps(db, shipId)).toEqual([]);
  expect(
    [...db.inventoryItem.by_character.filter(characterId)].some(
      (i) => i.definitionId === "glass",
    ),
  ).toBe(false);
  run((ctx) => expect(finishSurface(ctx, shipId, targetId)).toBe(false));
  const stable = JSON.stringify(["pane", shipId, deck, gap.targetId]);
  expect(db.objectLifecycle.objectId.find(stable)).toBeTruthy();
  expect(db.objectLifecycle.objectId.find(targetId)).toBeNull();
  const id = JSON.stringify([shipId, "private", row.gaps[0].roomA]);
  run((ctx) => ctx.db.propertyLock.insert({ id, mode: "Private", grade: 1 }));
  shoot();
  shoot();
  shoot();
  expect(openGaps(db, shipId)).toEqual([]);
  const chip = [...db.surfaceDamage.iter()][0]!;
  expect(chip.marks[0].hits).toBe(3);
  const pass = surfaceRepairId(chip.id, chip.marks[0], false);
  run((ctx) => expect(finishSurface(ctx, shipId, pass)).toBe(true));
  expect(db.surfaceDamage.count()).toBe(0n);
  run((ctx) => ctx.db.propertyLock.id.delete(id));
  harness.withReducerTx(world.operatorAuth, (ctx) => {
    const actor = ctx.db.character.id.find(characterId)!;
    const hit = resolveStructureImpact(ctx, actor, Math.PI, 1.1, 0);
    enable();
    deckHits(ctx, actor, deck, "shotgun", [hit, hit, hit], 0, false);
  });
  expect(openGaps(db, shipId)).toEqual([]);
  expect([...db.surfaceDamage.iter()][0]!.marks[0].hits).toBe(3);
}, 60000);

function testStation() {
  const w = stationWorld();
  w.db.stationDoorState = table("id", { by_station: "stationId" });
  w.db.hullMarksShown = table("id", { by_ship: "shipId" });
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
  });
  enable();
  return w;
}

test("a fixed station pane lets a chest-high shot through until staff replace it, with the sill still solid", () => {
  const w = testStation(),
    ctx = w.as(1);
  const pane = [...w.structure().decks.values()]
    .flatMap((d) => d.openings)
    .find((o) => o.id === "arrivals--wharf--window-1")!;
  const [ax, ay] = pane.a,
    [bx, by] = pane.b;
  const angle = Math.atan2(by - ay, ax - bx);
  w.add(1, [
    (ax + bx) / 2 - Math.sin(angle) * 0.7,
    (ay + by) / 2 - Math.cos(angle) * 0.7,
  ]);
  const actor = w.db.character.id.find("c1");
  w.db.stationVisit.characterId.find(actor.id).deck = pane.deck;
  const shot = (slope = 0) =>
    resolveStructureImpact(ctx, actor, angle, 1.1, slope);
  const hit = shot();
  expect(hit.targetId).toBe(pane.id);
  deckHits(
    ctx,
    actor,
    stationDeckId(STATION, pane.deck),
    "shotgun",
    [hit, hit, hit],
    0,
    false,
  );
  expect(shot().targetId).not.toBe(pane.id);
  expect(shot(-1).targetId).toBe(pane.id);
  deckHits(
    ctx,
    actor,
    stationDeckId(STATION, pane.deck),
    "compact-pistol",
    [shot(-1)],
    -1,
    false,
  );
  w.db.shipCargoContainer = table("id", { by_ship: "shipId" });
  w.db.shipCargoContainer.insert({
    id: "in-window",
    shipId: STATION,
    deckId: stationDeckId(STATION, pane.deck),
    sizeClass: "cargo-crate-tall",
    x: (ax + bx) / 2 - 0.5,
    y: (ay + by) / 2 - 0.5,
    quarterTurns: 0,
  });
  ctx.timestamp.microsSinceUnixEpoch += 300000000n;
  stepSurfaceDamage(ctx);
  expect(shot().targetId).not.toBe(pane.id);
  w.db.shipCargoContainer.id.delete("in-window");
  w.db.placedGear = table("id", { by_ship: "shipId" });
  w.db.placedGear.insert({
    id: "gear",
    shipId: STATION,
    deckId: stationDeckId(STATION, pane.deck),
    localX: (ax + bx) / 2,
    localY: (ay + by) / 2,
  });
  ctx.timestamp.microsSinceUnixEpoch += 15000000n;
  stepSurfaceDamage(ctx);
  expect(shot().targetId).not.toBe(pane.id);
  w.db.placedGear.id.delete("gear");
  ctx.timestamp.microsSinceUnixEpoch += 15000000n;
  stepSurfaceDamage(ctx);
  expect(shot().targetId).toBe(pane.id);
  expect(w.db.surfaceDamage.iter().flatMap((r: any) => r.marks)).toHaveLength(
    1,
  );
  ctx.timestamp.microsSinceUnixEpoch += 900000000n;
  stepSurfaceDamage(ctx);
  expect(w.db.surfaceDamage.count()).toBe(0n);
});

test("ten gunners at ten rounds per second cost ten writes on one side, including bursts", () => {
  const { ctx, db } = testStation();
  for (let tick = 0; tick < 20; tick++) {
    ctx.timestamp.microsSinceUnixEpoch += 50000n;
    batchHullHits(ctx, () => {
      if (tick % 2 === 0)
        for (let n = 0; n < 10; n++)
          for (let pellet = 0; pellet < 8; pellet++)
            hullHit(ctx, "ship", [4, n + pellet * 0.001], "kinetic", [1, 0]);
    });
  }
  const [row] = db.surfaceDamage.iter();
  expect(db.surfaceDamage.writes + Number(db.surfaceDamage.count())).toBe(10);
  expect(row.marks).toHaveLength(10);
  expect(row.marks[0]).toMatchObject({ hits: 80, y: 0 });
  // Separate player commands commit separately. Each shotgun burst still costs one write.
  const before = db.surfaceDamage.writes;
  for (let n = 0; n < 100; n++)
    batchHullHits(ctx, () => {
      for (let pellet = 0; pellet < 8; pellet++)
        hullHit(ctx, "ship", [4, n + 10], "kinetic", [1, 0]);
    });
  expect(db.surfaceDamage.writes - before).toBe(100);
  expect(db.surfaceDamage.iter()[0].marks).toHaveLength(100);
  expect(db.surfaceDamage.iter()[0].marks[0].y).toBe(10);
});

test("only the struck metre of ship glazing can be vaulted", () => {
  const wall = {
    id: "partition:wall",
    a: [0, 0] as [number, number],
    b: [4, 0] as [number, number],
    halfWidthM: 0,
  };
  const gap = { ax: 1, ay: 0, bx: 2, by: 0, sillM: SHIP_WINDOW_SILL_M };
  expect(openPartitions([wall], [gap]).map((s) => [s.a[0], s.b[0]])).toEqual([
    [0, 1],
    [2, 4],
  ]);
  expect(
    openPartitions(
      [wall],
      [
        { ...gap, sillM: WINDOW_SILL_M },
        { ...gap, bx: 1.5 },
      ],
    ),
  ).toEqual([wall]);
});

test("intact glass preserves the original guest sight graph on every current ship plan", () => {
  for (const pin of CURRENT_SHIP_PINS) {
    const doc = prefabById(pin.prefabId)!;
    const layout = prefabLayout(
      doc,
      prefabComponentCatalogFor(pin.catalogRevision),
    );
    const instance = {
      id: doc.id,
      revision: 1n,
      documentJson: JSON.stringify({
        layout,
        prefab: { document: doc, catalog: pin.catalogRevision },
      }),
    };
    const ship = prefabToShipMetres(doc);
    for (const deck of layout.decks) {
      const edges = doc.edges.filter((e) => (e.deck ?? 0) === deck.order);
      const transparentPortals = edges
        .filter((e) =>
          ["window", "wall.glazed", "canopy", "canopy.upright"].includes(
            e.type,
          ),
        )
        .map((e) => ({
          id: e.id,
          a: ship(e.a),
          b: ship(e.b),
          kind: "glazed" as const,
        }));
      const doors = edges.filter((e) => e.type.startsWith("door."));
      const original = compileDeckVisibilityGraph(layout, deck.id, {
        transparentPortals,
        doorIdMap: Object.fromEntries(
          doors.map((e) => ["opening-" + e.id, e.id]),
        ),
      });
      const before = {
        ...original,
        portals: original.portals.map((p) =>
          doors.some((d) => d.id === p.sourceId && d.type === "door.forcefield")
            ? { ...p, opaqueWhenClosed: false }
            : p,
        ),
      };
      const current = deckVisibilityGraphFor(instance, deck)!;
      // Graph equality covers all viewpoints and door combinations, including the auto doors.
      expect(current, doc.id).toEqual(before);
      for (const room of before.rooms) {
        const tile = room.polygons[0];
        const at = {
          observerX: tile.reduce((n, p) => n + p[0], 0) / tile.length,
          observerY: tile.reduce((n, p) => n + p[1], 0) / tile.length,
          mode: "visitor_scoped" as const,
        };
        expect(
          computeInteriorVisibility(current, at).visibleRoomIds,
          doc.id + "/" + room.roomId,
        ).toEqual(computeInteriorVisibility(before, at).visibleRoomIds);
      }
    }
  }
}, 60000);

test("cleaning and replacing a ship in a firing step cannot resurrect earlier hits", () => {
  const { ctx, db } = testStation();
  const fire = (y: number) => hullHit(ctx, "ship", [4, y], "kinetic", [1, 0]);
  fire(0);
  batchHullHits(ctx, () => {
    fire(1);
    cleanMarks(db, "ship", (p) => p.y < 2);
    fire(2);
  });
  expect(
    db.surfaceDamage.iter()[0].marks.map((p: { y: number }) => p.y),
  ).toEqual([2]);
  batchHullHits(ctx, () => {
    fire(3);
    clearSurfaceDamage(db, "ship");
  });
  expect(db.surfaceDamage.count()).toBe(0n);
  batchHullHits(ctx, () => {
    fire(4);
    clearSurfaceDamage(db, "ship");
    fire(5);
  });
  expect(
    db.surfaceDamage.iter()[0].marks.map((p: { y: number }) => p.y),
  ).toEqual([5]);
});
test("one more hit on a full hull side sends only the groups that changed", () => {
  const { ctx, db } = testStation();
  const shipId = "00000000-0000-4000-8000-000000000001";
  const fire = (n: number) =>
    hullHit(ctx, shipId, [4, n / 10], "kinetic", [1, 0]);
  const bytes = (row: ReturnType<typeof projectSurface>[number]) => {
    const writer = new BinaryWriter(16384);
    surfaceDamageProjection.serialize(writer, row);
    return writer.offset;
  };
  for (let n = 0; n < 100; n++) fire(n);
  const first = db.surfaceDamage.iter()[0],
    views = projectSurface(first);
  fire(100);
  const next = projectSurface(db.surfaceDamage.iter()[0]);
  const changed = next.filter(
    (r) =>
      JSON.stringify(r) !== JSON.stringify(views.find((v) => v.id === r.id)),
  );
  expect(changed.length).toBeLessThanOrEqual(2);
  expect(next.flatMap((r) => r.marks)).toHaveLength(100);
  const wire = changed.reduce((n, r) => n + bytes(r), 0);
  expect(wire).toBeLessThan(bytes(first) / 3);
  const shown = next[0];
  expect(surfaceRepairId(shown.id, shown.marks[0], false)).toEqual(
    surfaceRepairId(first.id, shown.marks[0], false),
  );
  // BSATN payload, before transport compression and subscription framing.
  expect([bytes(first), wire]).toEqual([9431, 1383]);
});

function glassShip(pin: typeof FED_WREN_PLAN_PIN) {
  const world = createWorldTestContext();
  world.configureStarterPrefab(pin);
  const session = world.connectDevPlayer("glazier");
  const { characterId, shipId } = world.enterPlayer(session, "Engineer");
  const { harness } = world,
    { db } = harness;
  const deck = db.constructionLocation.characterId.find(characterId)!.deckId;
  const run = (fn: Parameters<typeof harness.withReducerTx>[1]) =>
    harness.withReducerTx(session.auth, fn);
  const binding = () => shipPrefabBinding(db, shipId)!;
  const shoot = () =>
    run((ctx) => {
      const { doc, catalog } = shipPrefabBinding(ctx.db, shipId)!;
      const toShip = prefabToShipMetres(doc);
      const actor = ctx.db.character.id.find(characterId)!;
      const hits = deriveInterior(doc, 0, catalog).partitions.flatMap(
        ({ type, a, b }, i) => {
          if (type !== "window" && type !== "wall.glazed") return [];
          const hit: import("./combat-impact").ShotHit = {
            kind: "glass",
            targetId: "wall-" + i,
            point: toShip([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]),
            normal: [1, 0, 0],
            distanceM: 1,
          };
          return [hit, hit, hit];
        },
      );
      enable();
      deckHits(ctx, actor, deck, "compact-pistol", hits, 0, false);
    });
  const change = (command: VesselCommand) =>
    run((ctx) => {
      const actor = ctx.db.character.id.find(characterId)!;
      const ship = shipInBerth(ctx, actor, "", shipId, {
        requireStation: false,
        allowDamage: true,
      });
      const edit = editVessel(ship.design, [command], {
        catalog: ship.catalog,
        profile: PLAYER_PROFILE,
      });
      if (!edit.ok) throw Error(JSON.stringify(edit.problems));
      rebuild(ctx, actor, ship, edit.document, ship.instance.revision + 1n);
    });
  const mendPanes = () =>
    run((ctx) => {
      for (const { repair } of surfaceSteps(ctx.db, shipId, [0, 0]))
        if (repair?.kind === "surface" && repair.broken)
          expect(finishSurface(ctx, shipId, repair.damageId)).toBe(true);
    });
  return {
    world,
    shipId,
    characterId,
    db,
    run,
    shoot,
    binding,
    session,
    change,
    mendPanes,
  };
}

test("adding a Wren hull tile keeps shown and pending marks on their plan positions", () => {
  const { world, shipId, run, db, binding, change } =
    glassShip(FED_WREN_PLAN_PIN);
  const origin = prefabOrigin(binding().doc);
  const hit = (y: number) =>
    run((ctx) => {
      enable();
      hullHit(ctx, shipId, [2, y], "kinetic", [1, 0]);
    });
  hit(0);
  world.stepWorldTicks(7);
  hit(1);
  change({ do: "hull-add", cell: [-1, -4] });
  const next = binding().doc;
  expect(Math.hypot(...prefabOrigin(next).map((x, i) => x - origin[i]))).toBe(
    0.5,
  );
  const positions = () =>
    [...db.hullMarksShown.by_ship.filter(shipId)].flatMap((row) =>
      row.marks.map((m) => [m.x, m.y]),
    );
  const expected = [0, 1].map((y) =>
    prefabToShipMetres(next)([origin[0] + y, origin[1] - 2]),
  );
  expect(positions()).toEqual(expected.slice(0, 1));
  world.stepWorldTicks(7);
  expect(positions()).toEqual(expected);
}, 30000);

test("a private room requires its broken window to be repaired before the lock changes", () => {
  const { shipId, characterId, db, run, shoot, binding, mendPanes } = glassShip(
    FED_WAYFARER_PLAN_PIN,
  );
  shoot();
  const broken = openGaps(db, shipId);
  const door = binding().logic!.doors.find((d) =>
    broken.some((g) => g.roomA === d.innerRoom || g.roomB === d.innerRoom),
  )!;
  expect(door).toBeDefined();
  const id = lockKey(shipId, "private", door.innerRoom!);
  const operate = (action: string) =>
    run((ctx) =>
      operateLock(ctx, {
        action,
        target:
          action === "Inspect"
            ? door.deviceId
            : lockKey(shipId, "door", door.deviceId),
        expectedRevision: 0n,
        operationId: "window-lock",
      }),
    );
  run((ctx) => {
    ctx.db.ownStation.insert({
      shipId,
      characterId,
      ownerName: "Engineer",
      soldBy: "",
      createdMicros: 0n,
      padReserveSpent: false,
    });
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX: door.center[0],
      localY: door.center[1],
    });
  });
  operate("Inspect");
  expect(() => operate("Mark private")).toThrow(/glass/);
  expect(() => operate("Owner")).toThrow(/glass/);
  expect(db.propertyLock.id.find(id)).toBeFalsy();
  expect(openGaps(db, shipId)).toEqual(broken);
  mendPanes();
  operate("Mark private");
  expect(db.propertyLock.id.find(id)?.mode).toBe("Private");
  shoot();
  expect(
    openGaps(db, shipId).some((g) =>
      [g.roomA, g.roomB].includes(door.innerRoom!),
    ),
  ).toBe(false);
}, 30000);

test("the yard deducts replacement glass but pays the same for cosmetic marks", () => {
  const { shipId, db, run, shoot, mendPanes } = glassShip(FED_WREN_PLAN_PIN);
  const offer = () => used({ db }, shipId)!;
  const clean = offer();
  run((ctx) => {
    enable();
    hullHit(ctx, shipId, [2, 0], "kinetic");
  });
  expect(offer().ship).toEqual(clean.ship);
  expect(offer().damaged).toBe(false);
  shoot();
  const damaged = offer();
  expect(damaged.damaged).toBe(true);
  const count = openGaps(db, shipId).length;
  expect(count).toBeGreaterThan(0);
  expect(damaged.ship.bill.glass).toBe(clean.ship.bill.glass - count);
  expect(damaged.ship.credits).toBeLessThan(clean.ship.credits);
  mendPanes();
  expect(offer().ship).toEqual(clean.ship);
  expect(offer().damaged).toBe(false);
}, 30000);

test.each([
  ["fed.m.wayfarer-plan", 6, -7],
  ["fed.m.crest-plan", 0, -6],
  ["fed.m.heron-plan", 7, 8],
  ["cw.m.cutter-plan", 0, -6],
] as const)(
  "adding hull to %s keeps broken glass on the same plan segment",
  (id, x, y) => {
    const { shipId, db, shoot, binding, change } = glassShip(
      CURRENT_SHIP_PINS.find((p) => p.prefabId === id)!,
    );
    shoot();
    const gaps = () => openGaps(db, shipId);
    const before = gaps();
    change({ do: "hull-add", cell: [x, y] });
    const { doc, catalog } = binding(),
      parts = deriveInterior(doc, 0, catalog).partitions;
    const after = gaps();
    expect(after).toHaveLength(before.length);
    expect(
      after.some(
        (g) =>
          before.find((p) => p.edgeId === g.edgeId)?.targetId !== g.targetId,
      ),
    ).toBe(true);
    for (const g of after) {
      const p = parts[Number(g.targetId.slice(5))];
      expect(prefabToShipMetres(doc)(p.a)).toEqual([g.ax, g.ay]);
      expect(prefabToShipMetres(doc)(p.b)).toEqual([g.bx, g.by]);
      expect(before.some((o) => o.edgeId === g.edgeId)).toBe(true);
    }
    shoot();
    expect(gaps()).toEqual(after);
    if (id === "fed.m.wayfarer-plan") {
      // A room edit replaces just one broken pane with solid wall.
      const { a, b } = parts[Number(after[0].targetId.slice(5))];
      change({ do: "wall", a: [...a], b: [...b], to: "wall" });
      expect(gaps().map((g) => g.targetId)).toEqual(
        after.slice(1).map((g) => g.targetId),
      );
    }
  },
  60000,
);

test("every breakable pane on every current ship takes both hand and drone repairs", () => {
  let count = 0;
  for (const pin of CURRENT_SHIP_PINS) {
    const { world, shipId, characterId, db, run, shoot } = glassShip(pin);
    shoot();
    const panes = () =>
      [...db.surfaceDamage.by_ship.filter(shipId)].flatMap((r) =>
        r.panes.map((p) => ({ p, id: surfaceRepairId(r.id, p, true) })),
      );
    const broken = panes();
    count += broken.length;
    for (const { p, id } of broken) {
      const why = pin.prefabId + "/" + p.targetId;
      expect(p.hits, why).toBe(3);
      run((ctx) => {
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(characterId)!,
          localX: p.x + 1,
          localY: p.y + 1,
        });
        giveItems(ctx, characterId, [{ item: "glass", count: 1 }]);
        api.startHandRepair(ctx, { targetId: id, withKits: true });
      });
      world.advanceMicros(60000000n);
      run(stepHandRepairs);
      expect(db.handRepairEnd.characterId.find(characterId)?.outcome, why).toBe(
        "done",
      );
    }
    expect(panes(), pin.prefabId).toHaveLength(0);
    shoot();
    expect(panes()).toHaveLength(broken.length);
    run((ctx) => {
      for (const { repair } of surfaceSteps(ctx.db, shipId, [0, 0])) {
        if (repair?.kind === "surface" && repair.damageId.startsWith("pane:"))
          expect(
            finishSurface(ctx, shipId, repair.damageId),
            pin.prefabId,
          ).toBe(true);
      }
    });
    expect(openGaps(db, shipId)).toHaveLength(0);
    expect(panes()).toHaveLength(0);
  }
  expect(count).toBeGreaterThanOrEqual(31);
}, 120000);

test("a broken ship window stops walking and low shots but allows a vault onto clear floor", () => {
  const { world, shipId, db, run, shoot, characterId } =
    glassShip(FED_WREN_PLAN_PIN);
  world.stepWorldTicks(2);
  shoot();
  const all = openGaps(db, shipId);
  expect(all.length).toBeGreaterThan(0);
  const deckId = db.constructionLocation.characterId.find(characterId)!.deckId;
  const frame = constructionCollision(
    { db },
    db.constructionInstance.id.find(shipId)!,
    deckId,
  );
  for (const g of all) {
    const { ax, ay, bx, by } = g;
    expect(g.sillM).toBe(11 / 16);
    for (const side of [1, -1]) {
      const dx = (by - ay) * side,
        dy = (ax - bx) * side;
      const x = (ax + bx) / 2 - dx * 0.55,
        y = (ay + by) / 2 - dy * 0.55;
      const bearing = Math.atan2(dx, dy);
      const over = findVault(frame, { x, y }, bearing, false);
      if (!over || over.heightM !== SHIP_WINDOW_SILL_M) continue;
      const walked = sweepDeckCircle(
        frame,
        { shipId, deckId, position: [x, y] },
        [dx, dy],
        0.3,
      );
      expect(walked.contacts.some((id) => id.startsWith("window-sill:"))).toBe(
        true,
      );
      expect((over.toX - x) * dx + (over.toY - y) * dy).toBeGreaterThan(0.55);
      run((ctx) => {
        const actor = {
          ...ctx.db.character.id.find(characterId)!,
          localX: x,
          localY: y,
        };
        saveCharacter(ctx, actor);
        expect(
          resolveStructureImpact(ctx, actor, bearing, 1, -1.3),
        ).toMatchObject({ targetId: g.targetId, kind: "wall" });
        expect(
          resolveStructureImpact(ctx, actor, bearing, 1, 0).targetId,
        ).not.toBe(g.targetId);
      });
      run((ctx) => api.claimInputControl(ctx, {}));
      run((ctx) => api.vault(ctx, { bearing, sprint: false }));
      expect(db.character.id.find(characterId)).toMatchObject({
        localX: over.toX,
        localY: over.toY,
      });
      return;
    }
  }
  throw Error("No clear Wren window");
}, 60000);

test("two viewers share the published hull side while a pane breaks without waiting for the next update", () => {
  const { world, shipId, session, run, shoot } = glassShip(FED_WREN_PLAN_PIN);
  const other = world.connectDevPlayer("hull-observer");
  world.enterPlayer(other, "Observer");
  world.stepWorldTicks();
  const seen = (viewer: typeof session) =>
    world.harness.withReducerTx(viewer.auth, (ctx) =>
      visibleSurfaceDamage(ctx).filter((row) => row.shipId === shipId),
    );
  const hit = (y: number) =>
    run((ctx) => {
      enable();
      hullHit(ctx, shipId, [4, y], "kinetic", [1, 0]);
    });
  hit(1);
  shoot();
  expect(
    seen(session)
      .flatMap((r) => r.panes)
      .some((p) => p.hits === 3),
  ).toBe(true);
  world.stepWorldTicks(6);
  expect(seen(session).filter((r) => r.side)).toEqual([]);
  hit(2);
  world.stepWorldTicks();
  const hull = seen(session).filter((r) => r.side);
  expect(hull.flatMap((r) => r.marks)).toHaveLength(2);
  expect(seen(other)).toEqual(hull);
  hit(3);
  expect(seen(other)).toEqual(hull);
  world.stepWorldTicks(7);
  expect(seen(other)).toEqual(seen(session).filter((r) => r.side));
  expect(seen(other).flatMap((r) => r.marks)).toHaveLength(3);
  run((ctx) => clearSurfaceDamage(ctx.db, shipId));
  expect(seen(other)).toEqual([]);
}, 60000);

test("a side flushes once on the configured deadline, including same-step hits, and never restores a repair", () => {
  const { ctx, db } = testStation();
  setEconomyFactors({
    "setting:battle-marks:enabled": { price: 2 },
    "setting:battle-marks:hullHz": { price: 1 / 3 },
  });
  const fire = (y: number) => hullHit(ctx, "ship", [4, y], "kinetic", [1, 0]);
  fire(0);
  ctx.timestamp.microsSinceUnixEpoch += 999999n;
  fire(1);
  stepSurfaceDamage(ctx);
  expect(db.hullMarksShown.count()).toBe(0n);
  ctx.timestamp.microsSinceUnixEpoch += 1n;
  batchHullHits(ctx, () => {
    fire(2);
    stepSurfaceDamage(ctx);
  });
  const shown = () =>
    db.hullMarksShown.iter()[0].marks.map((m: { y: number }) => m.y);
  expect(shown()).toEqual([0, 1, 2]);
  cleanMarks(db, "ship", (m) => m.y === 0);
  expect(shown()).toEqual([1, 2]);
  fire(3);
  cleanMarks(db, "ship", (m) => m.y === 1);
  expect(shown()).toEqual([1, 2]);
  ctx.timestamp.microsSinceUnixEpoch += 1000000n;
  stepSurfaceDamage(ctx);
  expect(shown()).toEqual([2, 3]);
  const n = db.hullMarksShown.writes;
  ctx.timestamp.microsSinceUnixEpoch += 1000000n;
  stepSurfaceDamage(ctx);
  expect(db.hullMarksShown.writes).toBe(n);
  fire(4);
  clearSurfaceDamage(db, "ship");
  ctx.timestamp.microsSinceUnixEpoch += 1000000n;
  stepSurfaceDamage(ctx);
  expect(db.hullMarksShown.count()).toBe(0n);
});

test("one second of ten gunners on a full hull side counts both halves of each subscription change", () => {
  function measure(together: boolean) {
    const { ctx, db } = testStation(),
      ship = "00000000-0000-4000-8000-000000000001";
    const fire = (n: number) =>
      hullHit(ctx, ship, [4, n / 10], "kinetic", [1, 0]);
    for (let n = 0; n < 100; n++) fire(n);
    ctx.timestamp.microsSinceUnixEpoch += 500000n;
    stepSurfaceDamage(ctx);
    const start = db.surfaceDamage.writes;
    const snapshot = () =>
      new Map(
        projectSurface(db.hullMarksShown.iter()[0]).map((r) => [r.id, r]),
      );
    let old = snapshot(),
      added = 0,
      removed = 0;
    const bytes = (
      a: ReturnType<typeof snapshot>,
      b: ReturnType<typeof snapshot>,
    ) => {
      const writer = new BinaryWriter(16384);
      for (const [id, row] of a)
        if (JSON.stringify(row) !== JSON.stringify(b.get(id)))
          surfaceDamageProjection.serialize(writer, row);
      return writer.offset;
    };
    // Each burst spreads across eight distinct places. Cycle through 200 positions.
    // Ten synchronized volleys or a separate command every 10 ms. Check what a
    // viewer receives after every transaction, including the final quiet flush.
    const observe = () => {
      const next = snapshot();
      added += bytes(next, old);
      removed += bytes(old, next);
      old = next;
    };
    const width = together ? 10 : 1;
    for (let i = 0; i < 100; i++) {
      if (i % width === 0) {
        batchHullHits(ctx, () => {
          for (let gun = i; gun < i + width; gun++)
            for (let pellet = 0; pellet < 8; pellet++)
              fire((100 + gun * 8 + pellet) % 200);
        });
        observe();
      }
      ctx.timestamp.microsSinceUnixEpoch += 10000n;
      if (i % 5 === 4) {
        stepSurfaceDamage(ctx);
        observe();
      }
    }
    ctx.timestamp.microsSinceUnixEpoch += 500000n;
    stepSurfaceDamage(ctx);
    observe();
    expect(db.hullMarksShown.iter()[0].marks).toEqual(
      db.surfaceDamage.iter()[0].marks,
    );
    expect(added + removed).toBeLessThan(100000);
    return {
      privateWrites: db.surfaceDamage.writes - start,
      shown: db.hullMarksShown.writes,
      added,
      removed,
    };
  }
  expect([measure(true), measure(false)]).toEqual([
    { privateWrites: 13, shown: 3, added: 34302, removed: 34302 },
    { privateWrites: 103, shown: 3, added: 34302, removed: 34302 },
  ]);
});

test("stages, bursts, melee blows and brokenScreensAt work across station glass kinds", () => {
  const w = testStation(),
    ctx = w.as(1);
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  const station = w.structure();
  const lookup = stationGlassLookup(station);

  // Screen breaks on 2nd hit (0 -> 2 -> 3); brokenScreensAt allocates nothing while whole/cracked.
  const screen = lookup.byId.get("screen:screen-hq-wall")!;
  const deckId = stationDeckId(STATION, screen.deck);
  expect(brokenScreensAt(w.db, STATION, deckId)).toBe(EMPTY_BROKEN_SCREENS);

  const smx = (screen.a[0] + screen.b[0]) / 2,
    smy = (screen.a[1] + screen.b[1]) / 2;
  const sdx = screen.b[0] - screen.a[0],
    sdy = screen.b[1] - screen.a[1],
    slen = Math.hypot(sdx, sdy);
  const sfx = sdy / slen,
    sfy = -sdx / slen;
  const screenZ = (screen.low + screen.high) / 2;
  w.add(1, [smx + sfx * 1.0, smy + sfy * 1.0]);
  const actor = w.db.character.id.find("c1");
  w.db.stationVisit.characterId.find(actor.id).deck = screen.deck;
  const angle = Math.atan2(-sfx, -sfy);
  const slope = (screenZ - 1.3) / 1.0;

  const first = resolveStructureImpact(ctx, actor, angle, 3, slope);
  expect(first.kind).toBe("glass");
  expect(first.targetId).toBe(screen.id);
  deckHits(ctx, actor, deckId, "compact-pistol", [first], slope, false);
  const row1 = w.db.surfaceDamage.iter()[0];
  expect(row1.panes).toHaveLength(1);
  expect(row1.panes[0].hits).toBe(2);
  expect(brokenScreensAt(w.db, STATION, deckId)).toBe(EMPTY_BROKEN_SCREENS);

  // Melee blow finishes the screen and never leaves bullet marks on walls.
  deckHits(
    ctx,
    actor,
    deckId,
    "combat-knife",
    [
      first,
      {
        kind: "wall",
        targetId: "solid-wall-test",
        point: [smx, smy],
        normal: [sfx, sfy, 0],
        distanceM: 1.0,
      },
    ],
    slope,
    false,
    { melee: true },
  );
  const row2 = w.db.surfaceDamage.iter()[0];
  expect(row2.panes[0].hits).toBe(GLASS_BROKEN);
  expect(row2.marks).toHaveLength(0);
  expect(brokenScreensAt(w.db, STATION, deckId).has("screen-hq-wall")).toBe(
    true,
  );
  // Once broken, the next shot passes through the screen to the wall behind it.
  expect(resolveStructureImpact(ctx, actor, angle, 3, slope).kind).toBe("wall");

  // Automatic burst in one batched step writes the room row once.
  const rail = lookup.all.find(
    (p) =>
      p.use === "rail" &&
      !p.id.startsWith("rail:well:") &&
      Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) > 0.6,
  )!;
  const rmx = (rail.a[0] + rail.b[0]) / 2,
    rmy = (rail.a[1] + rail.b[1]) / 2;
  const rdx = rail.b[0] - rail.a[0],
    rdy = rail.b[1] - rail.a[1],
    rlen = Math.hypot(rdx, rdy);
  const rfx = rdy / rlen,
    rfy = -rdx / rlen;
  actor.localX = rmx - rfx * 0.9;
  actor.localY = rmy - rfy * 0.9;
  w.db.stationVisit.characterId.find(actor.id).deck = rail.deck;
  const railDeckId = stationDeckId(STATION, rail.deck);
  const railAngle = Math.atan2(rfx, rfy);
  const railSlope = (0.6 - 1.3) / 0.9;
  const railHit = resolveStructureImpact(ctx, actor, railAngle, 3, railSlope);
  expect(railHit.kind).toBe("glass");
  expect(railHit.targetId).toBe(rail.id);
  // Pre-seed the row so we count update writes during a burst.
  deckHits(
    ctx,
    actor,
    railDeckId,
    "compact-pistol",
    [railHit],
    railSlope,
    false,
  );
  const writesBefore = w.db.surfaceDamage.writes;
  batchHullHits(ctx, () => {
    deckHits(
      ctx,
      actor,
      railDeckId,
      "compact-pistol",
      [railHit],
      railSlope,
      false,
    );
    deckHits(
      ctx,
      actor,
      railDeckId,
      "compact-pistol",
      [railHit],
      railSlope,
      false,
    );
  });
  expect(w.db.surfaceDamage.writes - writesBefore).toBe(1);
  // Rail is now shattered (1 + 1 + 1 = 3) and low shot passes through it.
  expect(
    resolveStructureImpact(ctx, actor, railAngle, 3, railSlope).targetId,
  ).not.toBe(rail.id);
});

test("a locked glass door leaf cannot be broken, opened or shot through, and unlocked leaves mend only when clear", () => {
  const w = testStation(),
    ctx = w.as(1);
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  w.db.stationShopState = table("shopKey");
  const station = w.structure();
  const lookup = stationGlassLookup(station);
  const doorPane = lookup.byId.get("door:promw--guns:0")!;
  const dmx = (doorPane.a[0] + doorPane.b[0]) / 2,
    dmy = (doorPane.a[1] + doorPane.b[1]) / 2;
  const ddx = doorPane.b[0] - doorPane.a[0],
    ddy = doorPane.b[1] - doorPane.a[1],
    dlen = Math.hypot(ddx, ddy);
  const dfx = ddy / dlen,
    dfy = -ddx / dlen;
  const deckId = stationDeckId(STATION, doorPane.deck);

  // Stand outside `guns` in `promw` (y < 88), facing the closed glass door into `guns` (y > 88).
  w.add(1, [dmx + dfx * 0.8, dmy + dfy * 0.8]);
  const actor = w.db.character.id.find("c1");
  w.db.stationVisit.characterId.find(actor.id).deck = doorPane.deck;
  expect(station.roomAt(doorPane.deck, actor.localX, actor.localY)?.id).toBe(
    "promw",
  );
  const angle = Math.atan2(-dfx, -dfy);

  // Lock the glass door: shooting and blasting it leaves marks only; the leaf stays solid and locked.
  w.db.stationDoorState.insert({
    id: `${STATION}/promw--guns`,
    stationId: STATION,
    wayId: "promw--guns",
    phase: "closed",
    locked: true,
    sinceMicros: 0n,
    clearedMicros: 0n,
  });
  const lockedHit = resolveStructureImpact(ctx, actor, angle, 4, 0);
  expect(lockedHit.kind).toBe("glass");
  expect(lockedHit.targetId).toBe(doorPane.id);
  deckHits(
    ctx,
    actor,
    deckId,
    "shotgun",
    [lockedHit, lockedHit, lockedHit, lockedHit],
    0,
    false,
  );
  blastGlass(ctx, {
    shipId: STATION,
    deckId,
    x: actor.localX,
    y: actor.localY,
    radiusM: 4,
    weaponId: "frag-grenade",
    owner: actor.owner,
  });
  const lockedRows = w.db.surfaceDamage.iter();
  const lockedPanes = lockedRows.flatMap((r: any) => r.panes);
  expect(
    lockedPanes.filter(
      (p: any) =>
        p.targetId.startsWith("door:promw--guns:") ||
        p.targetId.includes("promw--guns"),
    ),
  ).toEqual([]);
  expect(
    lockedRows
      .filter((r: any) => r.roomId === "guns")
      .flatMap((r: any) => r.panes),
  ).toEqual([]);
  expect(w.db.stationDoorState.id.find(`${STATION}/promw--guns`).locked).toBe(
    true,
  );
  expect(resolveStructureImpact(ctx, actor, angle, 4, 0).targetId).toBe(
    doorPane.id,
  );
  // A screen inside the locked shop behind the door must also stay untouched by the outside blast.
  expect(brokenScreensAt(w.db, STATION, deckId)).toBe(EMPTY_BROKEN_SCREENS);

  // Unlock the public shop door: 3 hits shatter the leaf without creating a walking gap.
  w.db.stationDoorState.id.delete(`${STATION}/promw--guns`);
  deckHits(
    ctx,
    actor,
    deckId,
    "shotgun",
    [lockedHit, lockedHit, lockedHit],
    0,
    false,
  );
  expect(openGaps(w.db, STATION, deckId)).toHaveLength(0);
  expect(resolveStructureImpact(ctx, actor, angle, 4, 0).targetId).not.toBe(
    doorPane.id,
  );

  // Standing in the doorway delays mending past paneSeconds ("never into a body").
  actor.localX = dmx;
  actor.localY = dmy;
  ctx.timestamp.microsSinceUnixEpoch += 300_000_000n;
  stepSurfaceDamage(ctx);
  expect(
    w.db.surfaceDamage
      .iter()
      .flatMap((r: any) => r.panes)
      .some((p: any) => p.targetId === doorPane.id),
  ).toBe(true);
  // Step clear of the doorway and advance retrySeconds: pane mends cleanly.
  actor.localX = dmx + dfx * 0.8;
  actor.localY = dmy + dfy * 0.8;
  ctx.timestamp.microsSinceUnixEpoch += 15_000_000n;
  stepSurfaceDamage(ctx);
  expect(resolveStructureImpact(ctx, actor, angle, 4, 0).targetId).toBe(
    doorPane.id,
  );
});

test("blasts shatter nearby unobstructed glass and never reach glass behind a solid wall", () => {
  const w = testStation(),
    ctx = w.as(1);
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  const station = w.structure();
  const lookup = stationGlassLookup(station);
  const screen = lookup.byId.get("screen:screen-hq-wall")!;
  const deckId = stationDeckId(STATION, screen.deck);
  const smx = (screen.a[0] + screen.b[0]) / 2,
    smy = (screen.a[1] + screen.b[1]) / 2;
  const sdx = screen.b[0] - screen.a[0],
    sdy = screen.b[1] - screen.a[1],
    slen = Math.hypot(sdx, sdy);
  const sfx = sdy / slen,
    sfy = -sdx / slen;

  // Blast behind the solid wall (1 m on the -front side) must NOT reach the screen.
  blastGlass(ctx, {
    shipId: STATION,
    deckId,
    x: smx - sfx * 1.0,
    y: smy - sfy * 1.0,
    radiusM: 4,
    weaponId: "frag-grenade",
    owner: ctx.sender,
  });
  expect(brokenScreensAt(w.db, STATION, deckId)).toBe(EMPTY_BROKEN_SCREENS);

  // Blast 1 m in front of the screen shatters it immediately with normal facing the blast.
  blastGlass(ctx, {
    shipId: STATION,
    deckId,
    x: smx + sfx * 1.0,
    y: smy + sfy * 1.0,
    radiusM: 4,
    weaponId: "frag-grenade",
    owner: ctx.sender,
  });
  expect(brokenScreensAt(w.db, STATION, deckId).has("screen-hq-wall")).toBe(
    true,
  );
  const brokenPane = w.db.surfaceDamage
    .iter()
    .flatMap((r: any) => r.panes)
    .find((p: any) => p.targetId === screen.id);
  expect(brokenPane.hits).toBe(GLASS_BROKEN);
  expect(brokenPane.nx * sfx + brokenPane.ny * sfy).toBeGreaterThan(0.9);
});

test("lower-floor viewer sees broken upper balcony rails above the void without leaking interior damage", () => {
  const w = testStation();
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  w.db.account = table("owner");
  w.db.ship = table("id");
  w.db.hullMarksShown = table("id", { by_ship: "shipId" });
  w.db.retiredIdentity = table("source");
  w.db.authSession = table("id", { by_owner: "owner" });
  w.db.gameReadAccess = table("owner");
  const station = w.structure();
  const lookup = stationGlassLookup(station);

  // Find a balcony rail in `ring` (deck 3) overlooking `atrium` (deck 2),
  // plus a non-rail screen inside `ring` and a rail in an unrelated upper room (`hotel`).
  const ringRail = lookup.all.find(
    (p) =>
      p.use === "rail" &&
      p.deck === 3 &&
      p.room === "ring" &&
      !p.id.startsWith("rail:well:"),
  )!;
  const ringScreen = lookup.all.find(
    (p) => p.use === "screen" && p.deck === 3 && p.room === "ring",
  );
  const otherRail = lookup.all.find(
    (p) => p.use === "rail" && p.deck === 3 && p.room === "hotel",
  )!;

  // Put shooter 1 on deck 3 to break the ring rail, ring interior mark/screen, and hotel rail.
  w.add(1, [
    (ringRail.a[0] + ringRail.b[0]) / 2,
    (ringRail.a[1] + ringRail.b[1]) / 2,
  ]);
  const c1 = w.db.character.id.find("c1");
  c1.connected = true;
  w.db.stationVisit.characterId.find("c1").deck = 3;
  const deck3Id = stationDeckId(STATION, 3);
  const ctx1 = w.as(1);
  const hitOf = (p: typeof ringRail): import("./combat-impact").ShotHit => ({
    kind: "glass",
    targetId: p.id,
    point: [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2],
    normal: [1, 0, 0],
    distanceM: 0.5,
  });
  deckHits(
    ctx1,
    c1,
    deck3Id,
    "shotgun",
    [
      hitOf(ringRail),
      hitOf(ringRail),
      hitOf(ringRail),
      ...(ringScreen ? [hitOf(ringScreen), hitOf(ringScreen)] : []),
      {
        kind: "wall",
        targetId: "ring-secret-wall",
        point: [ringRail.a[0], ringRail.a[1]],
        normal: [1, 0, 0],
        distanceM: 0.5,
      },
      hitOf(otherRail),
      hitOf(otherRail),
      hitOf(otherRail),
    ],
    0,
    false,
  );

  // Put viewer 2 on deck 2 in `atrium` (below the void).
  const atrium = station.rooms.get("atrium")!;
  const [ax, ay] = atrium.floors[0]![0]!;
  const acx =
    atrium.floors[0]!.reduce((s, p) => s + p[0], 0) / atrium.floors[0]!.length;
  const acy =
    atrium.floors[0]!.reduce((s, p) => s + p[1], 0) / atrium.floors[0]!.length;
  w.add(2, [acx || ax, acy || ay]);
  const c2 = w.db.character.id.find("c2");
  c2.connected = true;
  w.db.stationVisit.characterId.find("c2").deck = 2;
  const ctx2 = w.as(2);

  const seenBelow = visibleSurfaceDamage(ctx2 as any);
  const ringRows = seenBelow.filter((r) => r.roomId === "ring");
  expect(ringRows.length).toBeGreaterThan(0);
  expect(ringRows.flatMap((r) => r.panes).map((p) => p.targetId)).toEqual([
    ringRail.id,
  ]);
  expect(ringRows.flatMap((r) => r.marks)).toEqual([]);
  expect(seenBelow.some((r) => r.roomId === "hotel")).toBe(false);

  // Move viewer 2 into `medical` (out of sight of `atrium`): upper rail visibility ends immediately.
  const med = station.rooms.get("medical")!;
  c2.localX =
    med.floors[0]!.reduce((s, p) => s + p[0], 0) / med.floors[0]!.length;
  c2.localY =
    med.floors[0]!.reduce((s, p) => s + p[1], 0) / med.floors[0]!.length;
  w.db.stationVisit.characterId.find("c2").deck = med.deck;
  expect(
    visibleSurfaceDamage(ctx2 as any).some((r) => r.roomId === "ring"),
  ).toBe(false);

  // Verify that a viewer below only reads deck 2 + primary keys of seen/upper-void rooms,
  // never scanning other decks or touching an out-of-sight room hit on deck 3.
  c2.localX = acx || ax;
  c2.localY = acy || ay;
  w.db.stationVisit.characterId.find("c2").deck = 2;
  const scannedFrames: string[] = [];
  const probedKeys: string[] = [];
  const origFilter = w.db.surfaceDamage.by_visible_frame.filter;
  const origFind = w.db.surfaceDamage.id.find;
  w.db.surfaceDamage.by_visible_frame.filter = (key: string) => {
    scannedFrames.push(key);
    return origFilter(key);
  };
  w.db.surfaceDamage.id.find = (id: string) => {
    probedKeys.push(id);
    return origFind(id);
  };
  const beforeOutOfSight = visibleSurfaceDamage(ctx2 as any);
  w.db.surfaceDamage.by_visible_frame.filter = origFilter;
  w.db.surfaceDamage.id.find = origFind;
  expect(scannedFrames).toEqual([
    JSON.stringify([STATION, stationDeckId(STATION, 2)]),
  ]);
  const hotelKey = JSON.stringify([STATION, deck3Id, "hotel", ""]);
  expect(probedKeys).not.toContain(hotelKey);
  // Another hit in `hotel` (deck 3, out of sight) leaves viewer 2's view completely unchanged.
  deckHits(ctx1, c1, deck3Id, "shotgun", [hitOf(otherRail)], 0, false);
  expect(visibleSurfaceDamage(ctx2 as any)).toEqual(beforeOutOfSight);
});

test("breaking rail, stair, lift and public door panes through deckHits never changes the real server walking frame", () => {
  const w = testStation();
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  const station = w.structure();
  const lookup = stationGlassLookup(station);
  const rail = lookup.all.find((p) => p.use === "rail" && p.deck === 2)!;
  const stair = lookup.all.find((p) => p.use === "stair" && p.deck === 2)!;
  const lift = lookup.all.find((p) => p.use === "lift" && p.deck === 2)!;
  const door = lookup.byId.get("door:promw--guns:0")!;
  const deckId = stationDeckId(STATION, 2);

  const hitOf = (p: typeof rail): import("./combat-impact").ShotHit => ({
    kind: "glass",
    targetId: p.id,
    point: [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2],
    normal: [1, 0, 0],
    distanceM: 0.5,
  });

  // Check real server walking frames at each pane's location before and after breaking all four via deckHits.
  const spots = [rail, stair, lift, door].map(
    (p) => [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2] as [number, number],
  );
  w.add(1, spots[0]!);
  const actor = w.db.character.id.find("c1");
  const ctx = w.as(1);
  const frameAt = ([x, y]: [number, number]) => {
    actor.localX = x;
    actor.localY = y;
    return stationFrame(ctx, stationPlace(ctx, actor)!);
  };
  const before = spots.map(frameAt);
  deckHits(
    ctx,
    actor,
    deckId,
    "shotgun",
    [rail, stair, lift, door].flatMap((p) => [hitOf(p), hitOf(p), hitOf(p)]),
    0,
    false,
  );
  expect(
    w.db.surfaceDamage
      .iter()
      .flatMap((r: any) => r.panes)
      .filter((p: any) => p.hits === GLASS_BROKEN),
  ).toHaveLength(4);
  expect(openGaps(w.db, STATION, deckId)).toHaveLength(0);
  expect(spots.map(frameAt)).toEqual(before);
});

test("thrown grenades ignore glass rails on the upper gallery while bullets still hit them", () => {
  const w = testStation();
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  w.db.constructionLocation = table("characterId");
  const station = w.structure();
  const rail = stationGlassLookup(station).all.find(
    (p) =>
      p.use === "rail" &&
      p.deck === 3 &&
      p.room === "ring" &&
      !p.id.startsWith("rail:well:") &&
      Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) > 0.6,
  )!;
  const mx = (rail.a[0] + rail.b[0]) / 2,
    my = (rail.a[1] + rail.b[1]) / 2;
  const dx = rail.b[0] - rail.a[0],
    dy = rail.b[1] - rail.a[1],
    len = Math.hypot(dx, dy);
  const fx = dy / len,
    fy = -dx / len;
  w.add(1, [mx - fx * 1.0, my - fy * 1.0]);
  w.db.stationVisit.characterId.find("c1").deck = 3;
  const actor = w.db.character.id.find("c1");
  const ctx = w.as(1);
  const angle = Math.atan2(fx, fy);
  const lowSlope = (0.6 - 1.3) / 1.0;

  const shot = resolveShotImpact(ctx, actor, angle, 6, lowSlope, false);
  expect(shot.kind).toBe("glass");
  expect(shot.targetId).toBe(rail.id);

  const thrown = resolveShotImpact(ctx, actor, angle, 6, lowSlope, true);
  expect(thrown.targetId).not.toBe(rail.id);
  expect(thrown.distanceM).toBeGreaterThan(shot.distanceM + 0.5);
});

test("a broken screen in an own hangar lets later shots pass through without rewriting its row", () => {
  const w = testStation();
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  w.db.ship = table("id");
  const station = w.structure();
  const screen = stationGlassLookup(station).byId.get("screen:screen-hq-wall")!;
  const mx = (screen.a[0] + screen.b[0]) / 2,
    my = (screen.a[1] + screen.b[1]) / 2;
  const dx = screen.b[0] - screen.a[0],
    dy = screen.b[1] - screen.a[1],
    len = Math.hypot(dx, dy);
  const fx = dy / len,
    fy = -dx / len;
  w.add(1, [mx + fx * 1.0, my + fy * 1.0]);
  const actor = w.db.character.id.find("c1");
  const hangarId = "own-hangar-ship-1";
  w.db.ship.insert({ id: hangarId, owner: actor.owner });
  const visit = w.db.stationVisit.characterId.find("c1");
  visit.deck = screen.deck;
  visit.hangarId = hangarId;
  const ctx = w.as(1);
  const deckId = stationDeckId(STATION, screen.deck, hangarId);
  const angle = Math.atan2(-fx, -fy);
  const slope = ((screen.low + screen.high) / 2 - 1.3) / 1.0;

  const first = resolveStructureImpact(ctx, actor, angle, 3, slope);
  expect(first.kind).toBe("glass");
  expect(first.targetId).toBe(screen.id);
  deckHits(ctx, actor, deckId, "compact-pistol", [first, first], slope, false);
  expect(brokenScreensAt(w.db, STATION, deckId).has("screen-hq-wall")).toBe(
    true,
  );

  // Subsequent shot along the exact same ray passes straight through the broken screen to the wall behind it.
  const writesBefore = w.db.surfaceDamage.writes;
  const after = resolveStructureImpact(ctx, actor, angle, 3, slope);
  expect(after.kind).toBe("wall");
  expect(after.targetId).not.toBe(screen.id);
  expect(w.db.surfaceDamage.writes).toBe(writesBefore);
});

test("one more hit in a 149-pane interior room sends only the 1 changed group in projectSurface", () => {
  const w = testStation();
  w.db.surfaceDamage = table("id", {
    by_ship: "shipId",
    by_open: "openFrame",
    by_due: "dueMs",
    by_visible_frame: "visibleFrame",
  });
  const station = w.structure();
  const ringPanes = stationGlassLookup(station).byRoom.get("ring")!;
  expect(ringPanes.length).toBeGreaterThanOrEqual(100);
  const deck3Id = stationDeckId(STATION, 3);
  w.add(1, [ringPanes[0]!.a[0], ringPanes[0]!.a[1]]);
  w.db.stationVisit.characterId.find("c1").deck = 3;
  const actor = w.db.character.id.find("c1");
  const ctx = w.as(1);
  const hitOf = (
    p: (typeof ringPanes)[number],
  ): import("./combat-impact").ShotHit => ({
    kind: "glass",
    targetId: p.id,
    point: [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2],
    normal: [1, 0, 0],
    distanceM: 0.5,
  });
  deckHits(
    ctx,
    actor,
    deck3Id,
    "shotgun",
    ringPanes.slice(0, -1).map(hitOf),
    0,
    false,
  );
  const fullRow = w.db.surfaceDamage.iter()[0];
  const beforeGroups = projectSurface(fullRow);
  const bytes = (row: ReturnType<typeof projectSurface>[number]) => {
    const writer = new BinaryWriter(32768);
    surfaceDamageProjection.serialize(writer, row);
    return writer.offset;
  };
  const ungroupedBytes = bytes(fullRow);

  // One more pane hit in the 149-pane room changes only its 1 hash group.
  deckHits(
    ctx,
    actor,
    deck3Id,
    "shotgun",
    [hitOf(ringPanes[ringPanes.length - 1]!)],
    0,
    false,
  );
  const afterRow = w.db.surfaceDamage.iter()[0];
  const afterGroups = projectSurface(afterRow);
  const changed = afterGroups.filter(
    (g) =>
      JSON.stringify(g) !==
      JSON.stringify(beforeGroups.find((b) => b.id === g.id)),
  );
  expect(changed).toHaveLength(1);
  expect(afterGroups.flatMap((g) => g.panes)).toHaveLength(ringPanes.length);
  const wireBytes = bytes(changed[0]!);
  expect(wireBytes).toBeLessThan(ungroupedBytes / 8);
  expect(surfaceRepairId(changed[0]!.id, changed[0]!.panes[0]!, true)).toEqual(
    surfaceRepairId(afterRow.id, changed[0]!.panes[0]!, true),
  );
});

test("ship screens and cabin glass break for owner, repair for 1 glass and rebind cleanly on refit", () => {
  const { shipId, characterId, db, run, binding, change, world } = glassShip(
    FED_WAYFARER_PLAN_PIN,
  );
  const deckId = db.constructionLocation.characterId.find(characterId)!.deckId;
  const lookup = shipGlassLookup(binding().doc, binding().catalog);
  const screen = lookup.all.find((p) => p.use === "screen")!;
  const shower = lookup.all.find((p) => p.use === "divider")!;
  const hitOf = (p: typeof screen): import("./combat-impact").ShotHit => ({
    kind: "glass",
    targetId: p.id,
    point: [(p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2],
    normal: [1, 0, 0],
    distanceM: 0.5,
  });

  // Non-owner cannot break ship screen or cabin glass (marks only).
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const actor = ctx.db.character.id.find(characterId)!;
    enable();
    deckHits(
      ctx,
      actor,
      deckId,
      "shotgun",
      [
        hitOf(screen),
        hitOf(screen),
        hitOf(shower),
        hitOf(shower),
        hitOf(shower),
      ],
      0,
      false,
    );
  });
  expect(brokenScreensAt(db, shipId, deckId)).toBe(EMPTY_BROKEN_SCREENS);
  expect(
    [...db.surfaceDamage.by_ship.filter(shipId)].flatMap((r) => r.panes),
  ).toHaveLength(0);

  // Owner breaks screen (2 hits) and shower glass (3 hits); no structural window gap is created.
  run((ctx) => {
    const actor = ctx.db.character.id.find(characterId)!;
    enable();
    deckHits(
      ctx,
      actor,
      deckId,
      "compact-pistol",
      [
        hitOf(screen),
        hitOf(screen),
        hitOf(shower),
        hitOf(shower),
        hitOf(shower),
      ],
      0,
      false,
    );
  });
  expect(openGaps(db, shipId)).toHaveLength(0);
  const brokenIds = brokenScreensAt(db, shipId, deckId, lookup.byId);
  for (const s of screen.shows ?? []) expect(brokenIds.has(s)).toBe(true);

  // Adding a hull tile shifts prefabOrigin; rebindSurfaces moves both broken panes accurately.
  const originBefore = prefabOrigin(binding().doc);
  change({ do: "hull-add", cell: [0, -9] });
  const originAfter = prefabOrigin(binding().doc);
  expect(originAfter).not.toEqual(originBefore);
  const afterPanes = [...db.surfaceDamage.by_ship.filter(shipId)].flatMap(
    (r) => r.panes,
  );
  expect(afterPanes).toHaveLength(2);
  const nextLookup = shipGlassLookup(binding().doc, binding().catalog);
  for (const p of afterPanes) {
    const spec = nextLookup.byId.get(p.targetId)!;
    expect(spec).toBeDefined();
    expect(
      Math.hypot(
        p.x - (spec.a[0] + spec.b[0]) / 2,
        p.y - (spec.a[1] + spec.b[1]) / 2,
      ),
    ).toBeLessThan(0.05);
  }

  // Present repair work offers 1 glass per broken pane and finishes cleanly.
  const steps = surfaceSteps(db, shipId, [0, 0]).filter(
    (s) =>
      s.repair?.kind === "surface" && s.repair.damageId.startsWith("pane:"),
  );
  expect(steps).toHaveLength(2);
  for (const s of steps) {
    expect(s.materialBill).toEqual({ glass: 1 });
    if (s.repair?.kind === "surface") {
      const id = s.repair.damageId;
      run((ctx) => expect(finishSurface(ctx, shipId, id)).toBe(true));
    }
  }
  expect(brokenScreensAt(db, shipId, deckId)).toBe(EMPTY_BROKEN_SCREENS);

  // Removing a fixture in a refit drops its broken pane instead of leaving it on the wrong place.
  const nextShower = nextLookup.all.find((p) => p.use === "divider")!;
  run((ctx) => {
    const actor = ctx.db.character.id.find(characterId)!;
    enable();
    deckHits(
      ctx,
      actor,
      deckId,
      "compact-pistol",
      [hitOf(nextShower), hitOf(nextShower), hitOf(nextShower)],
      0,
      false,
    );
  });
  expect(
    [...db.surfaceDamage.by_ship.filter(shipId)].flatMap((r) => r.panes),
  ).toHaveLength(1);
  run((ctx) => {
    const actor = ctx.db.character.id.find(characterId)!;
    const ship = shipInBerth(ctx, actor, "", shipId, {
      requireStation: false,
      allowDamage: true,
    });
    const stripped = {
      ...ship.design,
      fixtures: (ship.design.fixtures ?? []).filter(
        (f) => f.design !== "cabin.shower",
      ),
    };
    rebuild(ctx, actor, ship, stripped, ship.instance.revision + 1n);
  });
  expect(
    [...db.surfaceDamage.by_ship.filter(shipId)].flatMap((r) => r.panes),
  ).toHaveLength(0);
}, 30000);
