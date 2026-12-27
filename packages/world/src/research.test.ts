import { keepFreight } from "./station-freight";
import { stationThemesFor } from "./station-builder";
import { STATION_PATTERNS } from "@sidereal/content/station-patterns";
/** The research desk on the real module: a found piece, material and time become a blueprint, and
 * the blueprint becomes new pieces with the maker's name. */
import { beforeAll, expect, test } from "vitest";
import * as worldModule from "./index";
import {
  orderBill,
  orderedStats,
  orderLength,
  pieceBill,
  RESEARCH_LEVEL,
  STUDY_BILL,
  STUDY_RESEARCH_DATA,
} from "@sidereal/content/research";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { levelStart } from "@sidereal/sim/progression";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { freshProgress } from "./progression";
import { ownResearch, ownSpareShipParts } from "./research";
import { checkItemRolls } from "./item-rolls";
import { giveItems } from "./rules/quests";
import { shipMotionOf } from "./ship-motion";
import { placeOnStation } from "./station-plan-host";

const STATION = "research-keystone",
  DESK = { deck: 3, x: 161.6, y: 89.3 },
  AWAY = { deck: 3, x: 167, y: 90 };
const BOOTS = "wardrobe-epic-ridgeline-boots",
  GLOVES = "wardrobe-epic-ridgeline-gloves";
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string;
const db = () => world.harness.db as any;
const operator = <T>(run: (ctx: any) => T) =>
  world.harness.withReducerTx(world.operatorAuth, run);
const mine = <T>(run: (ctx: any) => T) =>
  world.harness.withReducerTx(session.auth, run);
const go = (to: typeof DESK) =>
  operator((ctx) => expect(placeOnStation(ctx, me, STATION, to)).toBe(true));
const order = (ctx: any) => ({
  expectedRevision: ctx.db.inventoryState.characterId.find(me).revision,
  operationId: ctx.newUuidV4().toString(),
});
const has = (definitionId: string) =>
  [...db().inventoryItem.by_character.filter(me)].filter(
    (i: any) => i.definitionId === definitionId,
  ) as any[];
const units = (id: string) =>
  has(id).reduce((n, i) => n + (i.quantity ?? 1), 0);
const give = (bill: Record<string, number>) =>
  mine((ctx) =>
    giveItems(
      ctx,
      me,
      Object.entries(bill).map(([item, count]) => ({ item, count })),
    ),
  );
const study = (itemId: string) =>
  mine((ctx) => worldModule.startStudy(ctx, { itemId, ...order(ctx) }));
const make = (definitionId: string) =>
  mine((ctx) => worldModule.startMaking(ctx, { definitionId, ...order(ctx) }));
const collect = () =>
  mine((ctx) => worldModule.collectResearch(ctx, order(ctx)));
const level = (n: number) =>
  operator((ctx) => {
    ctx.db.characterProgress.characterId.delete(me);
    ctx.db.characterProgress.insert({
      ...freshProgress(me),
      experience: BigInt(levelStart(n)),
    });
  });

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("researcher");
  let ship: string;
  ({ characterId: me, shipId: ship } = world.enterPlayer(
    session,
    "Researcher",
  ));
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

test("a spare piece and two hours teach the set, and ten minutes make a piece of it", () => {
  go(DESK);
  give({ [BOOTS]: 1, ...STUDY_BILL });
  const boots = has(BOOTS)[0].id;
  expect(() => study(boots)).toThrow(/level/);
  level(RESEARCH_LEVEL + 1);
  go(AWAY);
  expect(() => study(boots)).toThrow(/desk/);
  go(DESK);
  expect(() => make(GLOVES)).toThrow(/blueprint/);
  study(boots);
  expect(has(BOOTS)).toEqual([]);
  for (const id of Object.keys(STUDY_BILL)) expect(units(id), id).toBe(0);
  expect(() => collect()).toThrow(/ready/);

  world.advanceMicros(2n * 3_600_000_000n);
  collect();
  expect(mine((ctx) => ownResearch(ctx))).toMatchObject([
    { blueprints: ["ridgeline"], kind: "" },
  ]);
  expect(db().characterHullPlan.characterId.find(me).researchDelivered).toBe(
    BigInt(STUDY_RESEARCH_DATA),
  );

  // Without the material nothing begins; with it, one piece with the maker's name comes out.
  expect(() => make(GLOVES)).toThrow(/You need/);
  give(pieceBill(GLOVES)!);
  make(GLOVES);
  expect(() => make(GLOVES)).toThrow(/still works/);
  world.advanceMicros(600_000_000n);
  collect();
  const [gloves] = has(GLOVES);
  expect(db().itemRoll.itemId.find(gloves.id)).toMatchObject({
    itemLevel: RESEARCH_LEVEL + 1,
    makerName: "Researcher",
    source: "crafted",
  });
  expect(() => collect()).toThrow(/Nothing/);
  // Custom Order: the stats somebody names, for twice the material.
  const bill = orderBill(pieceBill(GLOVES)!),
    wanted = orderedStats(GLOVES).slice(-orderLength(GLOVES)).reverse(),
    order4 = (stats: readonly string[]) =>
      mine((ctx) =>
        worldModule.startCustomOrder(ctx, {
          definitionId: GLOVES,
          stats: [...stats],
          ...order(ctx),
        }),
      );
  give(bill);
  expect(() => order4(wanted)).toThrow(/Learn/);
  operator((ctx) =>
    ctx.db.characterTalent.insert({
      key: JSON.stringify([me, "custom-order"]),
      characterId: me,
      node: "custom-order",
      learnedMicros: 0n,
    }),
  );
  for (const wrong of [
    wanted.slice(1),
    [...wanted.slice(1), wanted[1]!],
    [...wanted.slice(1), "damage"],
  ])
    expect(() => order4(wrong)).toThrow(/Choose/);
  order4(wanted);
  for (const id of Object.keys(bill)) expect(units(id), id).toBe(0);
  world.advanceMicros(600_000_000n);
  collect();
  const made = db().itemRoll.itemId.find(
      has(GLOVES).find((i) => i.id !== gloves.id).id,
    ),
    stats = Object.keys(JSON.parse(made.statsJson)).slice(1);
  expect(stats.length).toBeGreaterThan(0);
  expect(stats).toEqual(wanted.slice(0, stats.length));
  // The operator's check rolls it again from its seed and finds the same.
  operator((ctx) => checkItemRolls(ctx));
  // What is known is not studied again.
  give({ [BOOTS]: 1 });
  expect(() => study(has(BOOTS)[0].id)).toThrow(/already/);
}, 120_000);

test("a station pattern needs its own sample and stays with the character who studied it", () => {
  go(DESK);
  level(RESEARCH_LEVEL);
  give(STUDY_BILL);
  const [pattern, other] = STATION_PATTERNS;
  operator((ctx) =>
    keepFreight(
      ctx,
      ctx.db.character.id.find(me),
      STATION,
      pattern.sample,
      "common",
      1,
    ),
  );
  const sample = mine((ctx) => ownSpareShipParts(ctx)).find(
    (p) => p.definitionId === pattern.sample,
  )!;
  const learn = (planId: string) =>
    mine((ctx) =>
      worldModule.startPlanStudy(ctx, {
        planId,
        partId: sample.id,
        ...order(ctx),
      }),
    );
  expect(() => learn(other.id)).toThrow(/sample/);
  learn(pattern.id);
  expect(mine((ctx) => stationThemesFor(ctx.db, me))).toEqual(["industrial"]);
  world.advanceMicros(2n * 3600000000n);
  collect();
  expect(mine((ctx) => stationThemesFor(ctx.db, me))).toEqual([
    "industrial",
    pattern.theme,
  ]);
  expect(mine((ctx) => ownResearch(ctx))[0].blueprints).toContain(pattern.id);
  expect(
    mine((ctx) => ownSpareShipParts(ctx)).some((p) => p.id === sample.id),
  ).toBe(false);
  expect(() => learn(pattern.id)).toThrow(/already/);
}, 120000);
