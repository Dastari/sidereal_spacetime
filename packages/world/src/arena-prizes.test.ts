/** Where good items come from, on the real module: the arena and a quest, never the wreck of a gun platform. */
import { beforeAll, expect, test } from "vitest";
import * as worldModule from "./index";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { uniqueModel } from "@sidereal/sim/item-rolls";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { ownArenaPrizes } from "./arena-prizes";
import {
  damageComponent,
  prefabBindingOf,
  shipHullPercent,
} from "./combat-damage";
import { stepDefensePlatforms } from "./defense-platform";
import { hitDrone, stepStationDrones } from "./drones";
import { saveCharacter } from "./character-place";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { giveItems } from "./rules/quests";
import { shipMotionOf } from "./ship-motion";
import { placeOnStation } from "./station-plan-host";

const STATION = "prize-keystone";
const READY = { deck: 2, x: 110, y: 47 },
  ARENA = { deck: 2, x: 122, y: 48 };
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string, ship: string;
const db = () => world.harness.db as any;
const operator = <T>(run: (ctx: any) => T) =>
  world.harness.withReducerTx(world.operatorAuth, run);
const mine = <T>(run: (ctx: any) => T) =>
  world.harness.withReducerTx(session.auth, run);
const go = (to: typeof READY) =>
  operator((ctx) => expect(placeOnStation(ctx, me, STATION, to)).toBe(true));
const prizes = () => mine((ctx) => ownArenaPrizes(ctx));
const newItems = (before: Set<string>) =>
  [...db().inventoryItem.iter()].filter((i: any) => !before.has(i.id));
const itemIds = () =>
  new Set<string>([...db().inventoryItem.iter()].map((i: any) => i.id));

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("prize-fighter");
  ({ characterId: me, shipId: ship } = world.enterPlayer(session, "Fighter"));
  operator((ctx) =>
    ctx.db.stationPlanHost.insert({
      stationId: STATION,
      planId: KEYSTONE_PLAN.id,
      name: "Keystone",
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, ship) as any).systemId,
      factionId: "",
      x: 5_000,
      y: 5_000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    }),
  );
}, 120_000);

/** Fight from the first wave on until `waves` are cleared. */
function fight(
  order: { side: string; level: number; fire?: string },
  waves = 5,
) {
  go(READY);
  mine((ctx) =>
    worldModule.spawnDrones(ctx, {
      ...{ droneType: "scout", count: 2, behaviour: "strafe" },
      ...{ armourId: "none", fire: "full", returns: "waves" },
      ...order,
    }),
  );
  go(ARENA);
  const standing = () =>
    [...db().stationDrone.iter()].filter((d: any) => d.intent !== "dead");
  for (let wave = 1; wave <= waves; wave++) {
    const drones = standing() as any[];
    operator((ctx) => {
      for (const d of drones)
        hitDrone(ctx, {
          ...{ droneId: d.id, characterId: me, from: ARENA, damage: 10_000 },
          ...{ distanceM: 9, weaponId: "rifle", how: "shot" },
        });
    });
    for (let n = 0; n < 60 && !standing().length; n++) {
      world.advanceMicros(100_000n);
      operator((ctx) => stepStationDrones(ctx, STATION));
    }
    expect(standing().length).toBeGreaterThan(0);
  }
  go(READY);
  mine((ctx) => worldModule.clearDrones(ctx, {}));
}

test("the fifth wave of a faction's drones wins its Unique once, and the console hands it over", () => {
  const collect = (definitionId: string) =>
    mine((ctx) =>
      worldModule.collectArenaPrize(ctx, {
        definitionId,
        expectedRevision: ctx.db.inventoryState.characterId.find(me).revision,
        operationId: ctx.newUuidV4().toString(),
      }),
    );
  // Training fire and four waves are not enough.
  fight({ side: "riftjack", level: 10, fire: "training" });
  fight({ side: "riftjack", level: 10 }, 4);
  expect(prizes()).toEqual([]);

  fight({ side: "riftjack", level: 10 });
  const hasp = "unique-riftjack-hasp";
  expect(prizes()).toEqual([
    { definitionId: hasp, level: 10, collected: false },
  ]);
  expect(() => collect("unique-riftjack-mandrel")).toThrow();
  const before = itemIds();
  collect(hasp);
  const [item] = newItems(before) as any[];
  expect(item).toMatchObject({ definitionId: hasp, characterId: me });
  expect(db().itemRoll.itemId.find(item.id)).toMatchObject({
    quality: "epic",
    itemLevel: 10,
    source: "found",
  });
  expect(db().itemBinding.itemId.find(item.id).characterId).toBe(me);
  expect(() => collect(hasp)).toThrow();
  // The same fight again gives nothing more: the next gun needs level 15.
  fight({ side: "riftjack", level: 10 });
  expect(prizes()).toHaveLength(1);
}, 120_000);

test("a gun platform leaves only scrap, and is put back in order once nobody is near", () => {
  const destroy = (shipId: string) =>
    operator((ctx) => {
      const binding = prefabBindingOf(
        ctx.db.constructionInstance.id.find(shipId),
      )!;
      for (const m of binding.doc.mounts)
        if (
          prefabComponentDefinition(m.component, binding.catalog)?.kind ===
          "reactor"
        )
          damageComponent(ctx, shipId, `mount:${m.id}`, 1e6, false, {
            causationId: "test",
            actorId: me,
          });
    });
  const inWreck = (shipId: string) => {
    const pile = [...db().salvageContainer.iter()].find(
      (p: any) => p.sourceId === shipId && p.kind === "ship_wreck",
    );
    expect(pile).toBeTruthy();
    return [...db().inventoryItem.by_container.filter(pile.containerId)];
  };
  operator((ctx) =>
    worldModule.operatorInstallSentinel(ctx, {
      ...{ operationId: "prize-sentinel-01", x: 9_000, y: 0 },
    }),
  );
  const sentinel = [...db().defensePlatform.iter()][0].shipId;
  // Half an hour later, and nobody sees it happen.
  const later = (minutes: number) => {
    world.advanceMicros(BigInt(minutes) * 60_000_000n);
    operator((ctx) => stepDefensePlatforms(ctx));
    return [...db().shipComponentDamage.by_ship.filter(sentinel)].length > 0;
  };
  const shed = () => [...db().shipPieceShed.by_ship.filter(sentinel)].length;
  const nextTo = (y: number) =>
    operator((ctx) => {
      const at = shipMotionOf(ctx.db, ship)!;
      ctx.db.shipWorldMotion.shipId.update({ ...at, x: 9_000, y });
      saveCharacter(ctx, { ...ctx.db.character.id.find(me), shipId: ship });
    });
  destroy(sentinel);
  expect(inWreck(sentinel)).toEqual([]);
  expect(shed()).toBeGreaterThan(0);
  nextTo(300);
  expect(later(29)).toBe(true);
  expect(later(2), "a player is near").toBe(true);
  nextTo(2_000);
  expect(later(0)).toBe(false);
  expect(shed()).toBe(0);
  expect(shipHullPercent({ db: db() }, sentinel)).toBe(100);
  destroy(sentinel);
  expect(shed(), "scrap each time").toBeGreaterThan(0);
  // Once the wreck is gone, more hits on the dead hull leave no second one.
  operator((ctx) => {
    for (const pile of [...ctx.db.salvageContainer.iter()])
      ctx.db.salvageContainer.id.delete(pile.id);
    const [part] = prefabBindingOf(
      ctx.db.constructionInstance.id.find(sentinel),
    )!.doc.mounts.filter((m) => !m.component.startsWith("reactor."));
    expect(
      damageComponent(ctx, sentinel, `mount:${part!.id}`, 1e6, false, {
        causationId: "test",
        actorId: me,
      }).damage,
    ).toBeGreaterThan(0);
  });
  expect([...db().salvageContainer.iter()]).toEqual([]);
}, 60_000);

test("a quest pays gear of its own level, and a Unique only once", () => {
  const before = itemIds();
  const pays = (item: string) =>
    mine((ctx) => giveItems(ctx, me, [{ item, count: 1 }], undefined, 12));
  pays("pistol");
  pays("legend-hr12-bailiff");
  pays("legend-hr12-bailiff");
  const got = newItems(before) as any[];
  expect(got.map((i) => i.definitionId)).toEqual([
    "pistol",
    "legend-hr12-bailiff",
  ]);
  for (const { id } of got)
    expect(db().itemRoll.itemId.find(id).itemLevel).toBe(12);
}, 60_000);
