/** The server with technology 3 open: what a ship owner may fit, by level. */
import { beforeAll, expect, it, vi } from "vitest";
vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 3 }));
import { setEconomyFactors } from "@sidereal/content/economy-factors";
setEconomyFactors({ "setting:workshop:technology": { price: 3 } });

import * as worldModule from "./index";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { PLAN_STUDY } from "@sidereal/content/part-plans";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shipPartItemId } from "@sidereal/content/ship-part-items";
import { technologyPartId } from "@sidereal/content/technology";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { levelStart } from "@sidereal/sim/progression";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { shipBerths } from "@sidereal/sim/station-docking";
import { wingToStation } from "@sidereal/sim/station-structure";
import { createWorldTestContext } from "./module-test-harness";
import { giveItems } from "./rules/quests";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { freshProgress } from "./progression";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { keepFreight } from "./station-freight";
import { assertTechnologyPlan } from "./ship-technology";
import { placeOnStation } from "./station-plan-host";

const STATION = "hull-keystone";
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string, S: string;
let ops = 0;
const db = () => world.harness.db as any;
const operator = (run: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, run);

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("fitter");
  ({ characterId: me, shipId: S } = world.enterPlayer(session, "Fitter"));

  const layout = shopLayout(
    { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
    stationShop(SHIP_BUILD_SHOP_ID)!,
  )!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!;
  const [x, y] = wingToStation(wing, layout.desks[0]!.at);
  const berth = shipBerths(KEYSTONE_PLAN).find((b) => b.kind === "collar")!;
  const entryId = shipPrefabBinding(db(), S)!.eva!.entries[0]!.id;
  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      stationId: STATION,
      planId: KEYSTONE_PLAN.id,
      name: "Keystone",
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, S) as any).systemId,
      factionId: "",
      x: 5_000,
      y: 5_000,
      heading: 0,
      stage: "public",
      revision: 1n,
      updatedMicros: 0n,
    });
    ctx.db.stationBerthClaim.insert({
      shipId: S,
      stationId: STATION,
      berthKey: `${STATION}/${berth.id}`,
      berthId: berth.id,
      wantedBerthId: "",
      entryId,
      kind: "collar",
      characterId: me,
      phase: "docked",
      collarM: 0,
      shiftM: 0,
      fromX: 0,
      fromY: 0,
      fromVx: 0,
      fromVy: 0,
      fromHeading: 0,
      fromOmega: 0,
      toX: 0,
      toY: 0,
      toHeading: 0,
      moveSeconds: 0,
      collarOut: true,
      doorOpened: false,
      queuedMicros: 0n,
      expiresMicros: 0n,
      phaseMicros: 0n,
      revision: 1n,
    });
    expect(placeOnStation(ctx, me, STATION, { deck: layout.deck, x, y })).toBe(
      true,
    );
  });
}, 120_000);

const binding = () => shipPrefabBinding(db(), S)!;
/** The cooler of the ship, and the same one in technology 3. */
const cooler = () =>
  binding().doc.mounts.find((m) => m.component.startsWith("radiator."))!;
let plain: string, better: string;
function fitBetterCooler() {
  const args = {
    shipId: S,
    expectedInstanceRevision: db().constructionInstance.id.find(S).revision,
    commandsJson: JSON.stringify([
      {
        do: "replace",
        id: cooler().id,
        newId: `better-${++ops}`,
        what: better,
      },
    ]),
    expectedCredits: 100_000n,
    operationId: `fit-cooler-${ops}`,
  };
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.changeShip(ctx, args),
  );
}
const reachLevel = (level: number) =>
  operator((ctx) => {
    const row = ctx.db.characterProgress.characterId.find(me),
      experience = BigInt(levelStart(level));
    if (row)
      ctx.db.characterProgress.characterId.update({ ...row, experience });
    else ctx.db.characterProgress.insert({ ...freshProgress(me), experience });
  });

it("fits a cooler of technology 3 from level 20 on, and gives the old one back", () => {
  plain = cooler().component;
  better = technologyPartId(plain, 3);
  operator((ctx) =>
    keepFreight(
      ...([ctx, ctx.db.character.id.find(me), STATION] as const),
      ...([shipPartItemId(better), "common", 1, Infinity] as const),
    ),
  );
  operator((ctx) =>
    worldModule.operatorSetShipBuildMode(ctx, {
      operationId: "instant-build",
      mode: "instant",
    }),
  );
  const before = binding();
  reachLevel(19);
  expect(fitBetterCooler).toThrow("Technology 3 needs level 20");
  expect(binding().doc).toEqual(before.doc);

  reachLevel(20);
  fitBetterCooler();
  expect(cooler().component).toBe(better);
  expect(
    [...db().stationFreight.by_character.filter(me)].map(
      (row: any) => row.definitionId,
    ),
  ).toEqual([shipPartItemId(plain)]);
}, 120_000);

it("lets a machine make a better part only for somebody who knows its plan", () => {
  const order = (productId: string) => () =>
    operator((ctx) => assertTechnologyPlan(ctx, me, productId));
  expect(order("component:reactor.sm")).not.toThrow();
  expect(order("alloy-sheet")).not.toThrow();
  expect(order("component:reactor.t3.sm")).toThrow("learned the plan");
  operator((ctx) =>
    ctx.db.characterBlueprint.insert({
      id: `${me}|reactor-3`,
      characterId: me,
      blueprintId: "reactor-3",
      learnedMicros: 0n,
    }),
  );
  expect(order("component:reactor.t3.sm")).not.toThrow();
  expect(order("component:reactor.t3.xl")).not.toThrow();
  expect(order("component:reactor.t2.sm")).toThrow("learned the plan");
});

it("learns a plan at the research desk from a spare part of the station's freight", () => {
  const spare = [...db().stationFreight.by_character.filter(me)][0] as any,
    learned = technologyPartId(plain, 2),
    order = (ctx: any) => ({
      expectedRevision: ctx.db.inventoryState.characterId.find(me).revision,
      operationId: ctx.newUuidV4().toString(),
    }),
    study = (planId: string) =>
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.startPlanStudy(ctx, {
          ...{ planId, partId: spare.id },
          ...order(ctx),
        }),
      ),
    make = () =>
      operator((ctx) => assertTechnologyPlan(ctx, me, `component:${learned}`));
  operator((ctx) =>
    placeOnStation(ctx, me, STATION, { deck: 3, x: 161.6, y: 89.3 }),
  );
  // A plain part teaches technology 2, never 3, and the desk takes material as well.
  expect(() => study("radiator-3")).toThrow("Bring a spare part");
  expect(() => study("radiator-2")).toThrow();
  world.harness.withReducerTx(session.auth, (ctx) =>
    giveItems(
      ...([ctx, me] as const),
      Object.entries(PLAN_STUDY[2].bill).map(([item, count]) => ({
        ...{ item, count },
      })),
    ),
  );
  study("radiator-2");
  expect([...db().stationFreight.by_character.filter(me)]).toEqual([]);
  expect(make).toThrow("learned the plan");
  const collect = () =>
    world.harness.withReducerTx(session.auth, (ctx) =>
      worldModule.collectResearch(ctx, order(ctx)),
    );
  expect(collect).toThrow();
  world.advanceMicros(PLAN_STUDY[2].micros);
  collect();
  expect(make).not.toThrow();
}, 120_000);
