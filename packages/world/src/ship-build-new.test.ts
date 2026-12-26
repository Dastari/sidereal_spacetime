import { beforeAll, expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { bridgeStampId } from "@sidereal/content/ship-starts";
import {
  SHIP_BUILD_SHOP_ID,
  type ShipsAtCounter,
} from "@sidereal/sim/ship-build-quote";
import type { VesselCommand } from "@sidereal/sim/vessel-edit";
import { wingToStation } from "@sidereal/sim/station-structure";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipsAtCounter } from "./ship-build";
import { ownShipBuildQueue } from "./ship-build-queue";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { ownStationBerths } from "./station-docking";
import { keepFreight } from "./station-freight";
import { placeOnStation } from "./station-plan-host";

const STATION = "new-keystone",
  HULL = "fed.s.wren-plan";
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string, first: string;
let ops = 0;
const db = () => world.harness.db as any;
const run = <T>(f: (ctx: any) => T) =>
  world.harness.withReducerTx(session.auth, f);
const operator = (f: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, f);
const counter = (): ShipsAtCounter => JSON.parse(run(shipsAtCounter));
const room = (
  id: string,
  stamp: string,
  x: number,
  y: number,
): VesselCommand => ({ do: "room-stamp", id, stamp, at: [x, y] });
const SHELL = [
  room("bridge", bridgeStampId(HULL), 10, -4),
  room("hall", "room.corridor.3x2", 7, -1),
  room("lock", "room.airlock.3x3", 7, -4),
];
const begin = (commands: VesselCommand[], startId = HULL) =>
  run((ctx) =>
    worldModule.startNewShip(ctx, {
      ...{ startId, commandsJson: JSON.stringify(commands) },
      operationId: `new-${++ops}`,
    }),
  );
const works = () =>
  [...db().shipBuildQueue.by_character.filter(me)].find(
    (q: any) => q.newShipJson,
  ) as any;
/** Let the drones work until the number of steps is done, or they stop. */
const work = (steps = Infinity) => {
  for (let i = 0; i < steps && works(); i++) {
    const { stepFinishesMicros, currentStep } = works();
    const late = stepFinishesMicros - now();
    if (late > 0n) world.advanceMicros(late);
    wake();
    if (works()?.currentStep === currentStep) return;
  }
};
const now = () =>
  world.harness.withReducerTx(
    world.operatorAuth,
    (ctx) => ctx.timestamp.microsSinceUnixEpoch as bigint,
  );
const wake = () => {
  const row = db().shipBuildWake.shipId.find(works().shipId);
  operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake: row }));
};
const mine = () =>
  Object.fromEntries(
    [...db().stationFreight.by_character.filter(me)]
      .filter((r: any) => r.quantity)
      .map((r: any) => [r.definitionId, r.quantity]),
  );
const bring = (bill: Record<string, number>) =>
  operator((ctx) => {
    for (const [id, n] of Object.entries(bill))
      keepFreight(
        ...([ctx, ctx.db.character.id.find(me), STATION, id] as const),
        ...(["common", n, Infinity] as const),
      );
  });
const MATERIAL = {
  ...{ "alloy-sheet": 600, "metal-frame": 400, "pressure-seal": 100 },
  ...{ wire: 20, glass: 100, "hull-paint": 60, "polymer-resin": 300 },
  ...{ "iron-ingot": 2_000, "copper-cathode": 1_000, "nickel-ingot": 500 },
};

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("new-builder");
  ({ characterId: me, shipId: first } = world.enterPlayer(session, "Builder"));
  const layout = shopLayout(
    { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
    stationShop(SHIP_BUILD_SHOP_ID)!,
  )!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!;
  const [x, y] = wingToStation(wing, layout.desks[0]!.at);
  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: STATION, planId: KEYSTONE_PLAN.id, name: "Keystone" },
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, first) as any).systemId,
      ...{ factionId: "", x: 5_000, y: 5_000, heading: 0.5, stage: "public" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
    expect(placeOnStation(ctx, me, STATION, { deck: layout.deck, x, y })).toBe(
      true,
    );
  });
}, 120_000);

it("refuses a hull nobody has the plan for, and one that nobody could stand in", () => {
  expect(counter().newShip).toMatchObject({ problem: "" });
  expect(() => begin([], "fed.s.wren")).toThrow(/not built here/);
  expect(() => begin(SHELL.slice(0, 1))).toThrow(/Airlock is missing/);
  const wayfarer = "fed.m.wayfarer-plan";
  expect(() =>
    begin([room("b", bridgeStampId(wayfarer), 0, 0)], wayfarer),
  ).toThrow();
  expect(works()).toBeUndefined();
});

it("explains why a new hull that drones could start cannot fly yet", () => {
  expect(() =>
    run((ctx) =>
      worldModule.startDraftFlight(ctx, {
        ...{
          shipId: "",
          startId: HULL,
          trialId: "new",
          expectedInstanceRevision: 0n,
        },
        commandsJson: JSON.stringify(SHELL),
      }),
    ),
  ).toThrow(/missing.*reactor/i);
  expect(db().draftFlight.count()).toBe(0n);
  expect(works()).toBeUndefined();
});

it("flies a complete new plan before any material is supplied or a berth assigned", () => {
  const part = (
    id: string,
    what: string,
    x: number,
    y: number,
    turn?: "port" | "starboard" | "aft",
  ): VesselCommand => ({ do: "place", id, what, at: [x, y], turn });
  const commands = [
    ...SHELL,
    room("plant", "room.cargo.m", 4, -2),
    room("more", "room.corridor.2x2", 8, 1),
    part("power", "reactor.sm", 4, -2),
    part("fuel", "fuel-tank.sm", 5, 0),
    part("air", "life-support.sm", 8, 2),
    part("left", "thrust-block.sm", 0, -2, "aft"),
    part("right", "thrust-block.sm", 0, 2, "aft"),
    part("jet1", "rcs.sm", 10.5, -4, "starboard"),
    part("jet2", "rcs.sm", 10.5, 4, "port"),
    part("heat1", "radiator.md", 1, 1),
    part("heat2", "radiator.md", 1, -3),
    part("pump", "coolant-pump.sm", 6, -2),
  ];
  const trialId = "ready",
    before = mine(),
    count = db().ship.count();
  run((ctx) =>
    worldModule.startDraftFlight(ctx, {
      shipId: "",
      startId: HULL,
      trialId,
      expectedInstanceRevision: 0n,
      commandsJson: JSON.stringify(commands),
    }),
  );
  expect(db().draftFlight.count()).toBe(1n);
  expect(db().ship.count()).toBe(count);
  expect(works()).toBeUndefined();
  expect(mine()).toEqual(before);
  world.advanceMicros(1_801_000_000n);
  const [wake] = db().draftFlight.iter();
  operator((ctx) => worldModule.expireDraftFlight(ctx, { wake }));
  expect(db().draftFlight.count()).toBe(0n);
  expect(db().draftFlightState.count()).toBe(0n);
});

it("gives everything back when it is cancelled, also what stands already", () => {
  bring(MATERIAL);
  const before = mine();
  begin(SHELL);
  expect(works().status).toBe("active");
  expect(mine()).not.toEqual(before);
  work(3);
  expect(works().currentStep).toBe(3);
  expect(counter().newShip?.problem).toBe("");
  const { shipId } = works();
  run((ctx) =>
    worldModule.cancelShipBuildQueue(ctx, { shipId, operationId: "stop" }),
  );
  expect(works()).toBeUndefined();
  expect(mine()).toEqual(before);
});

it("stands at a free berth when it is done, waits when there is none, and is changed like any ship", () => {
  // Nothing in store: the drones wait, and go on by themselves.
  const held = mine();
  operator((ctx) => {
    for (const r of [...ctx.db.stationFreight.by_character.filter(me)])
      ctx.db.stationFreight.id.delete(r.id);
  });
  begin(SHELL);
  expect(works()).toMatchObject({ status: "paused_missing_material" });
  expect(() => begin(SHELL)).toThrow(/being built/);
  bring(held);
  world.advanceMicros(20_000_000n);
  wake();
  expect(works().status).toBe("active");
  const { shipId } = works();
  work(5);
  const building = counter().newShip!.building!;
  expect(building).toMatchObject({ shipId, startId: HULL });
  expect(building.done.map((c) => c.do)).toEqual(["room-stamp"]);
  const [row] = run(ownShipBuildQueue);
  expect(row).toMatchObject({
    shipId,
    currentStep: 5,
    currentLabel: "Corridor",
  });

  // Its station takes no ships at the moment it is ready.
  const station = (planId: string) =>
    operator((ctx) => {
      const host = ctx.db.stationPlanHost.stationId.find(STATION);
      ctx.db.stationPlanHost.stationId.update({ ...host, planId });
    });
  station("closed");
  work();
  expect(works()).toMatchObject({ status: "paused_no_berth" });
  expect(db().ship.id.find(shipId)).toBeNull();
  station(KEYSTONE_PLAN.id);
  for (let i = 0; i < 3 && works(); i++) {
    world.advanceMicros(20_000_000n);
    wake();
  }
  expect(works()).toBeUndefined();
  expect(db().gameShipAccess.shipId.find(shipId)).toMatchObject({
    ...{ characterId: me, lifecycle: "active" },
  });
  expect(run(ownStationBerths).find((b) => b.shipId === shipId)).toMatchObject({
    ...{ stationId: STATION, phase: "docked" },
  });
  world.stepWorldTicks(120);
  expect(db().stationBerthClaim.shipId.find(shipId).doorOpened).toBe(true);
  // Without a name of its own nothing stands on the hull.
  expect(db().ship.id.find(shipId).name).toBe("New ship");
  const { doc } = shipPrefabBinding(db(), shipId)!;
  expect(doc.rooms.map((r) => r.type).sort()).toEqual([
    ...["airlock", "bridge", "corridor"],
  ]);

  // Now it is a ship like the others: the next room and the reactor are an ordinary order.
  const ship = counter().ships.find((s) => s.shipId === shipId)!;
  expect(ship).toMatchObject({ problem: "" });
  expect(ship.designUpdate).toBeUndefined();
  run((ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      shipId,
      expectedInstanceRevision: BigInt(ship.revision),
      commandsJson: JSON.stringify([
        room("plant", "room.cargo.m", 4, -2),
        {
          ...{ do: "place", id: "r", what: "reactor.sm" },
          ...{ at: [4, -2], turn: "fore" },
        },
      ]),
      operationId: "plant",
    }),
  );
  expect(db().shipBuildQueue.shipId.find(shipId).status).toBe("active");
  expect(() =>
    run((ctx) =>
      worldModule.cancelShipBuildQueue(ctx, { shipId, operationId: "no" }),
    ),
  ).not.toThrow();
});

it("paints a ship for paint, calls it by the name on its hull, and shows others its colours", () => {
  const { shipId, revision } = counter().ships.find((s) => s.shipId !== first)!,
    look = {
      ...{ theme: "riftjack", cockpit: "dome", name: "LITTLE ROCK" },
      ...{ number: "7", emblem: "leaf" },
    },
    paint = () => mine()["hull-paint"] ?? 0;
  bring({ "hull-paint": 20 });
  const had = paint();
  run((ctx) =>
    worldModule.startShipBuildQueue(ctx, {
      ...{ shipId, expectedInstanceRevision: BigInt(revision) },
      commandsJson: JSON.stringify([{ do: "look", look }]),
      operationId: "paint",
    }),
  );
  expect(had - paint()).toBeGreaterThan(5);
  expect(db().ship.id.find(shipId).name).toBe("New ship");
  const queue = db().shipBuildQueue.shipId.find(shipId);
  world.advanceMicros(queue.stepFinishesMicros - now());
  operator((ctx) =>
    worldModule.wakeShipBuildQueue(ctx, {
      wake: ctx.db.shipBuildWake.shipId.find(shipId),
    }),
  );
  expect(db().shipBuildQueue.shipId.find(shipId)).toBeNull();
  expect(db().ship.id.find(shipId).name).toBe("LITTLE ROCK");
  expect(shipPrefabBinding(db(), shipId)!.doc).toMatchObject({
    ...{ theme: "riftjack", cockpit: "dome" },
    markings: { name: "LITTLE ROCK", number: "7", emblem: "leaf", own: true },
  });
  const seen = db().shipExterior.shipId.find(shipId).publishedExteriorAssetId;
  expect(seen).toMatch(/cockpit=dome.*letters=11.*theme=riftjack/);
  expect(seen).not.toMatch(/LITTLE/);
});
