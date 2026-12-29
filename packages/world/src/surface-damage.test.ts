import { BinaryWriter } from "spacetimedb";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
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
import { openPartitions, surfaceRepairId } from "@sidereal/sim/surface-damage";
import { saveCharacter } from "./character-place";
import { resolveStructureImpact } from "./combat-impact";
import {
  compartmentGeometry,
  openAirLinks,
  shipAirLeaks,
} from "./compartment-pressure";
import { createWorldTestContext } from "./module-test-harness";
import { giveItems } from "./rules/quests";
import { shipPrefabBinding } from "./ship-logic";
import { CURRENT_SHIP_PINS, FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { stationWorld, table, STATION } from "./station-test-world";
import {
  batchHullHits,
  cleanMarks,
  clearSurfaceDamage,
  projectSurface,
  deductBrokenGlass,
  deckHits,
  hullHit,
  mendStationSurfaces,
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
  run((ctx) => ctx.db.shipCargoContainer.insert(crate));
  expect(mend).toThrow(/nothing to repair/);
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
  mendStationSurfaces(ctx);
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
  mendStationSurfaces(ctx);
  expect(shot().targetId).not.toBe(pane.id);
  w.db.placedGear.id.delete("gear");
  ctx.timestamp.microsSinceUnixEpoch += 15000000n;
  mendStationSurfaces(ctx);
  expect(shot().targetId).toBe(pane.id);
  expect(w.db.surfaceDamage.iter().flatMap((r: any) => r.marks)).toHaveLength(
    1,
  );
  ctx.timestamp.microsSinceUnixEpoch += 900000000n;
  mendStationSurfaces(ctx);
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

test("open only the struck metre of a floor-height pane, preserving obstacles", () => {
  const wall = {
    id: "partition",
    a: [0, 0] as [number, number],
    b: [4, 0] as [number, number],
    halfWidthM: 0,
  };
  const gap = { ax: 1, ay: 0, bx: 2, by: 0, full: true };
  expect(openPartitions([wall], [gap]).map((s) => [s.a[0], s.b[0]])).toEqual([
    [0, 1],
    [2, 4],
  ]);
  expect(
    openPartitions(
      [wall],
      [
        { ...gap, full: false },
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
