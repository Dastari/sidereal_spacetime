/** The plan of today in the place of a parked Watch ship (#1652), against the real module. */
import { beforeEach, describe, expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  berthFrame,
  shipBerths,
  stationToWorld,
} from "@sidereal/sim/station-docking";
import { writeGroundPlacement } from "@sidereal/sim/ground-placement";
import { stationDockDeck } from "@sidereal/sim/station-structure";
import { updateShipWorldPose } from "./eva-docking";
import { isWatchShip } from "./faction-relations";
import * as worldModule from "./index";
import { access } from "./inventory";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { installPrefabShip } from "./prefab-ship-authority";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { shipDockingProfile } from "./station-berths";
import { fitOf, freshClaim, reserve } from "./station-docking";
import { placeOnStation } from "./station-plan-host";

const NAME = "Her own name",
  HOST = "keystone";
let world: WorldTestContext, player: TestSession, characterId: string;
let shipId: string, operations: number;
const db = () => world.harness.db as any;
const operator = (call: (ctx: any) => void) =>
  world.harness.withReducerTx(world.operatorAuth, call);
const next = () => `watch-test-${String(++operations).padStart(4, "0")}`;
const text = (v: unknown) =>
  JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
const receipt = (id: string) =>
  JSON.parse(db().shipOperatorOperation.operationId.find(id).summaryJson);
const replace = (dryRun: boolean, operationId = next()) => {
  // What it asks for stays the same when it is sent again.
  const again = db().shipOperatorOperation.operationId.find(operationId),
    { revision } = db().constructionInstance.id.find(shipId);
  operator((ctx) =>
    worldModule.operatorReplaceWatchShip(ctx, {
      ...{ operationId, dryRun, shipId },
      expectedInstanceRevision: again ? revision - 1n : revision,
    }),
  );
  return operationId;
};
const design = () => shipPrefabBinding(db(), shipId)!.doc;

/** A world of before #1652: the old patrol boat lies at N3. */
beforeEach(() => {
  operations = 0;
  world = createWorldTestContext();
  world.configureStarterPrefab();
  player = world.connectDevPlayer("Player");
  characterId = world.enterPlayer(player, "Player").characterId;
  const { systemId } = [...db().shipWorldMotion.iter()][0];
  operator((ctx) => {
    worldModule.operatorPlaceStation(ctx, {
      ...{ operationId: next(), stationId: HOST, name: "Keystone" },
      ...{ planId: KEYSTONE_PLAN.id, planRevision: KEYSTONE_PLAN.revision },
      ...{ systemId, factionId: "independent", stage: "public" },
      ...{ x: 9000, y: 0, heading: 0.4 },
    });
    const host = ctx.db.stationPlanHost.stationId.find(HOST)!;
    shipId = installPrefabShip(
      ctx,
      undefined,
      {
        ...{ prefabId: "cw.s.patrol", name: NAME },
        pose: { kind: "at", systemId, x: 9000, y: 300, heading: 0 },
      },
      { boardActor: false, unowned: true },
    ).shipId;
    const fit = fitOf(
        KEYSTONE_PLAN,
        { berthId: "N3" },
        shipDockingProfile(shipPrefabBinding(ctx.db, shipId)!),
      )!,
      [x, y] = stationToWorld(host, [fit.pose.x, fit.pose.y]);
    updateShipWorldPose(ctx, shipMotionOf<ShipMotionRow>(ctx.db, shipId)!, {
      ...{ x, y, vx: 0, vy: 0, omega: 0 },
      heading: host.heading + fit.pose.heading,
    });
    ctx.db.stationBerthClaim.insert({
      ...reserve(ctx, freshClaim(ctx, shipId, "", HOST, ""), fit),
      ...{ phase: "docked", doorOpened: true, expiresMicros: 0n },
    });
  });
}, 60_000);

describe("a parked ship of the Watch gets the plan of today", () => {
  test("a dry run says so and changes nothing", () => {
    const before = text([...db().constructionInstance.iter()]),
      said = receipt(replace(true));
    expect(said).toMatchObject({
      ...{ name: NAME, berthId: "N3", refusals: [], things: [] },
      from: { design: "cw.s.patrol" },
      to: { design: "cw.s.patrol-plan" },
    });
    expect(text([...db().constructionInstance.iter()])).toBe(before);
    expect(design().id).toBe("cw.s.patrol");
  });

  test("it keeps its ID, name and berth, and a second time changes nothing", () => {
    const ships = [...db().ship.iter()].length,
      gone = replace(false),
      plan = prefabById("cw.s.patrol-plan")!;
    expect(design()).toMatchObject({ id: plan.id, revision: plan.revision });
    expect(db().ship.id.find(shipId).name).toBe(NAME);
    expect([...db().ship.iter()]).toHaveLength(ships);
    expect(isWatchShip({ db: db() }, shipId)).toBe(true);
    const claim = db().stationBerthClaim.shipId.find(shipId);
    expect(claim).toMatchObject({
      ...{ stationId: HOST, berthId: "N3", phase: "docked" },
      ...{ entryId: "personnel-outer", doorOpened: true },
    });
    // Its own airlock lies at the collar of the same berth.
    const host = db().stationPlanHost.stationId.find(HOST),
      motion = shipMotionOf<ShipMotionRow>(db(), shipId)!,
      [x, y] = stationToWorld(host, [claim.toX, claim.toY]);
    expect([motion.x, motion.y]).toEqual([
      expect.closeTo(x, 6),
      expect.closeTo(y, 6),
    ]);
    // The old one is in the archive, so it can be looked up.
    expect(
      [...db().shipWipeArchive.by_operation.filter(gone)].some(
        ({ tableName }) => tableName === "constructionInstance",
      ),
    ).toBe(true);
    const all = () =>
      text([...db().constructionInstance.iter(), ...db().ship.iter()]);
    const after = all();
    replace(false, gone);
    expect(() => replace(false)).toThrow("newest plan already");
    expect(all()).toBe(after);
  });

  test("not while somebody is aboard, holds on to it, or is docked to it", () => {
    const actor = db().character.id.find(characterId);
    db().character.id.update({ ...actor, shipId });
    expect(() => replace(false)).toThrow("somebody is aboard");
    db().character.id.update(actor);
    db().shipDockingLink.insert({
      ...{ id: "l", collarAKey: "a", collarBKey: "b" },
      ...{ shipAId: "x", entryAId: "", shipBId: shipId, entryBId: "" },
      ...{ systemId: "", state: "docked", requestedBy: actor.owner },
      ...{ requestedByCharacterId: characterId, sealPressurized: false },
      ...{ revision: 1n, createdMicros: 0n, updatedMicros: 0n },
    });
    expect(() => replace(false)).toThrow("another ship is docked");
    expect(receipt(replace(true)).refusals).toHaveLength(1);
    db().shipDockingLink.id.delete("l");
    replace(false);
    expect(design().id).toBe("cw.s.patrol-plan");
  });

  test("what a player left aboard lies in front of the berth, whole", () => {
    const item = [...db().inventoryItem.by_character.filter(characterId)].find(
        (i: any) => !i.equipmentSlot,
      ),
      pockets = db().inventoryContainer.id.find(item.containerId),
      deck = [...db().constructionDeck.by_instance.filter(shipId)][0];
    operator((ctx) => {
      ctx.db.inventoryContainer.insert({
        ...pockets,
        ...{ id: "left", shipId, carried: false, parentItemId: "" },
        ...{ localX: 1, localY: 1 },
      });
      ctx.db.inventoryItem.id.update({ ...item, containerId: "left" });
      ctx.db.storageBinding.insert({
        ...{ id: "left-b", characterId, containerId: "left" },
        placementId: writeGroundPlacement({
          ...{ version: 2, itemId: item.id, instanceId: shipId },
          ...{ deckId: deck.id, elevationM: 0.1875 },
        }),
      });
    });
    const said = receipt(replace(false));
    expect(said.things).toEqual([
      expect.objectContaining({ characterId, itemId: item.id }),
    ]);
    expect(db().inventoryItem.id.find(item.id)).toEqual({
      ...item,
      containerId: "left",
    });
    const box = db().inventoryContainer.id.find("left"),
      { at } = berthFrame(
        KEYSTONE_PLAN,
        shipBerths(KEYSTONE_PLAN).find(({ id }) => id === "N3")!,
      );
    expect(box.shipId).toBe(HOST);
    expect(Math.hypot(box.localX - at[0], box.localY - at[1])).toBeLessThan(6);
    // Its owner reaches it there, and it is not lost with the old ship.
    let reach = false;
    operator((ctx) => {
      const { stationId, x, y } = said.thingsGoTo;
      placeOnStation(ctx, characterId, stationId, {
        ...{ deck: stationDockDeck(KEYSTONE_PLAN), x: x - 0.5, y },
      });
    });
    world.harness.withReducerTx(player.auth, (ctx: any) => {
      reach = !!access(ctx)?.canItem(item.id);
    });
    expect(reach).toBe(true);
  });
});
