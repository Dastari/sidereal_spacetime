import { afterEach, expect, test } from "vitest";
import { setEconomyFactors } from "@sidereal/content/economy-factors";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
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
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { stationWorld, table, STATION } from "./station-test-world";
import {
  batchHullHits,
  deckHits,
  hullHit,
  mendStationSurfaces,
  surfaceSteps,
  finishSurface,
} from "./surface-damage";
import { openGaps } from "./surface-damage-tables";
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

  expect(mend).toThrow(/glass/);

  run((ctx) => giveItems(ctx, characterId, [{ item: "glass", count: 1 }]));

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
  ctx.timestamp.microsSinceUnixEpoch += 300000000n;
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
