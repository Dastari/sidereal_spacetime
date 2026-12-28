import { expect, test } from "vitest";
import { CREDITS } from "@sidereal/content/currencies";
import { MASTERS } from "@sidereal/content/npcs";
import { DELIVERY_ROUTES } from "@sidereal/content/shop-economy";
import * as world from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { installPrefabShip } from "./prefab-ship-authority";
import { armCrewShip } from "./crew-ship-rounds";
import { damageComponent } from "./combat-damage";
import { addGridCrate } from "./grid-storage-test-fixture";
import { addToCrate, itemsIn } from "./factory-lines";
import { moneyOf } from "./wallet";
import type { ownFlightCalls } from "./flight-calls";
import { fightingParts } from "./pirate-ships";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";

test("a visible caller gets one real patch kit at close range, pays once, remembers and disappears out of reach", () => {
  const v = pilotedShip("ship-help", FED_WREN_PLAN_PIN),
    { db, pilot, shipId, characterId } = v;
  const { x, y, systemId } = v.motion(),
    id = MASTERS[0]!.id;
  const calls = () =>
    (world.ownFlightCalls as unknown as typeof ownFlightCalls)(
      v.harness.viewContext(pilot.auth),
    );
  let hull = "",
    engine = "";
  v.operator((ctx) => {
    const { shipId: freight } = installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: DELIVERY_ROUTES.supply.ship,
        name: "Freighter",
        pose: { kind: "at", x: x + 80, y, systemId, heading: 0 },
      },
      { boardActor: false, unowned: true },
    );
    hull = freight;
    armCrewShip(ctx, hull, false);
    const now = ctx.timestamp.microsSinceUnixEpoch,
      due = now + 300_000_000n;
    ctx.db.merchantCaptain.insert({
      id,
      home: "",
      stationId: "",
      from: "",
      stage: "flight",
      since: now,
      due,
      credits: 250n,
      small: false,
      item: "iron-ore",
      quantity: 1,
      damage: "",
      escort: "",
      fee: 12n,
      alongside: 0n,
      covered: false,
      called: false,
    });
    ctx.db.freighter.insert({
      shipId: hull,
      deliveryId: id,
      stationId: "",
      arrivesMicros: due,
      stage: "hauling",
      stageMicros: now,
      threatShipId: "",
      stuckMicros: 0n,
      aloneMicros: 0n,
    });
    addGridCrate(ctx.db, shipId, "kit");
  });
  v.stepWorldTicks(8);
  const reply = (call: ReturnType<typeof calls>[number]) =>
    v.run(pilot.auth, (ctx) =>
      world.answerFlightCall(ctx, {
        shipId: call.shipId,
        kind: call.kind,
        since: call.since,
        credits: call.credits,
        sequence: v.next(),
      }),
    );
  const offer = calls()[0]!;
  expect(offer.kind).toBe("escort");
  reply(offer);
  expect(calls()[0]?.kind).toBe("cover");
  v.operator((ctx) => {
    const motion = shipMotionOf<ShipMotionRow>(ctx.db, hull)!;
    const mains = fightingParts(ctx, motion).filter((p) => p.kind === "main");
    engine = mains[1]!.id;
    damageComponent(ctx, hull, mains[0]!.id, 100_000, false, {
      causationId: "detached",
    });
    expect(
      ctx.db.shipComponentDamage.id.find(hull + "|" + mains[0]!.id)?.state,
    ).toBe("detached");
  });
  v.stepWorldTicks(6);
  expect(calls()[0]?.kind).toBe("cover");
  v.operator((ctx) => {
    damageComponent(ctx, hull, engine, 500, false, {
      causationId: "damaged",
    });
    expect(ctx.db.shipComponentDamage.id.find(hull + "|" + engine)?.state).toBe(
      "damaged",
    );
  });
  v.stepWorldTicks(6);
  const call = calls()[0]!;
  expect(call.kind).toBe("repair");
  const amount = () => moneyOf(db, characterId, CREDITS).balance,
    start = amount();
  expect(() => reply(call)).toThrow("patch kit");
  expect(amount()).toBe(start);
  v.operator((ctx) => {
    expect(addToCrate(ctx, "kit", "patch-kit", 1)).toBe(1);
  });
  v.move({ x: x - 180 });
  v.stepWorldTicks(2);
  expect(() => reply(call)).toThrow("within");
  v.move({ x });
  v.stepWorldTicks(2);
  reply(call);
  expect(() => reply(call)).toThrow();
  expect(itemsIn({ db }, "kit")).toHaveLength(0);
  expect(db.shipComponentDamage.id.find(hull + "|" + engine)).toBeFalsy();
  expect(db.merchantCaptain.id.find(id)?.credits).toBe(250n - call.credits);
  expect(amount()).toBe(start + call.credits);
  expect(
    db.captainMemory.id.find(JSON.stringify([id, characterId]))?.event,
  ).toBe("rescue");
  v.move({ x: x + 60000 });
  v.stepWorldTicks(8);
  expect(calls()).toEqual([]);
}, 90000);
