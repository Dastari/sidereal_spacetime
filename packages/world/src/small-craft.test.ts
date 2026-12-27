import { expect, it } from "vitest";
import { CREDITS } from "@sidereal/content/currencies";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { fighterModules } from "@sidereal/sim/fighter-modules";
import { HAND_REPAIR_REACH_M, boxDistanceM } from "@sidereal/sim/hand-repair";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { buildOrderMaterials } from "@sidereal/sim/ship-build-queue";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { exteriorSwapsOf } from "@sidereal/sim/ship-exterior";
import { shipOrder } from "@sidereal/sim/ship-order";
import { VOXEL_SIZE_M, isVoxelBreached } from "@sidereal/sim/ship-voxel-damage";
import { wingToStation } from "@sidereal/sim/station-structure";
import {
  editVessel,
  PLAYER_PROFILE,
  type VesselCommand,
} from "@sidereal/sim/vessel-edit";
import { designLines, editDesignLines } from "@sidereal/sim/vessel-lines";
import { damageComponent } from "./combat-damage";
import { constructionCollision } from "./construction-doors";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { REGISTERED_PREFAB_PINS } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { applyShipVoxelDamage } from "./ship-voxel-damage";
import { setUpShelves } from "./station-economy";
import { keepFreight } from "./station-freight";
import { placeOnStation, returnToShip } from "./station-plan-host";
import { changeMoney } from "./wallet";

type Point = [number, number];
const HOST = { x: 5_000, y: 5_000, heading: 0.5 };

/** The smallest ships have no spare engine room, no magazine and no room to walk round a machine. So
 * they go through everything that a player does with a ship (#1036, #434). One of each kind, with the
 * two drives that differ most. */
it.each(["fed.xs.fighter-plan", "au.s.shuttle-plan"])(
  "%s starts, fights, is patched by its pilot, and the station mends it",
  (prefabId) => {
    const pin = REGISTERED_PREFAB_PINS.find((p) => p.prefabId === prefabId)!,
      ship = pilotedShip(prefabId, pin, prefabId.length),
      { shipId, characterId, pilot, run, operator, intent } = ship,
      db = ship.db as any,
      { doc, catalog } = shipPrefabBinding(db, shipId)!;
    const seconds = (s: number, throttle = 0) => {
      for (let i = 0; i < s * 2; i++) {
        intent(throttle);
        ship.stepWorldTicks(10);
      }
    };
    const speed = () => Math.hypot(ship.motion().vx, ship.motion().vy);
    seconds(4, 1);
    expect(speed()).toBeGreaterThan(10);
    seconds(8);
    expect(speed()).toBeLessThan(0.5);

    const guns = doc.mounts.filter(({ component }) => /cannon/.test(component));
    expect(guns.length).toBeGreaterThan(0);
    for (const { id: mountId } of guns)
      run(pilot.auth, (ctx) =>
        worldModule.fireShipMountAt(ctx, {
          ...{ shipId, mountId, localHeading: 0 },
          operationId: `shot-${mountId}`,
        }),
      );

    // The pilot can reach every fitting from inside, without a suit.
    ship.helm(false);
    const { deckId } = db.constructionLocation.characterId.find(characterId),
      instance = db.constructionInstance.id.find(shipId),
      spots: Point[] = [];
    operator((ctx) => {
      const floor = constructionCollision(ctx, instance, deckId);
      for (let x = -12; x < 12; x += 0.25)
        for (let y = -8; y < 8; y += 0.25)
          if (canOccupyDeck(floor, { shipId, deckId, position: [x, y] }, 0.3))
            spots.push([x, y]);
    });
    const objects = prefabShipObjects(doc, catalog);
    const nearest = (mountId: string) => {
      const { min, max } = objects.find((o) => o.id === `mount:${mountId}`)!,
        [low, , high] = planRectToShip(doc, [
          ...[min[0], min[1], max[0], max[1]],
        ] as never) as unknown as [Point, Point, Point];
      return spots
        .map((at) => ({ at, m: boxDistanceM(at, low, high) }))
        .sort((a, b) => a.m - b.m)[0]!;
    };
    expect(
      doc.mounts.filter(({ id }) => nearest(id).m > HAND_REPAIR_REACH_M - 0.1),
    ).toEqual([]);

    const stand = ([localX, localY]: readonly [number, number]) => {
      operator((ctx) =>
        ctx.db.character.id.update({
          ...ctx.db.character.id.find(characterId)!,
          ...{ localX, localY },
        }),
      );
      ship.stepWorldTicks(2);
    };
    const patch = (targetId: string) => {
      run(pilot.auth, (ctx) =>
        worldModule.startHandRepair(ctx, { targetId, withKits: false }),
      );
      ship.stepWorldTicks(20 * 13);
      expect(db.handRepairEnd.characterId.find(characterId)?.outcome).toBe(
        "done",
      );
    };
    const engine = doc.mounts.find(({ id }) => /^main/.test(id))!.id,
      harm = () => db.shipComponentDamage.id.find(`${shipId}|mount:${engine}`),
      holes = () =>
        [...db.shipVoxelDamage.by_ship.filter(shipId)].filter((cell) =>
          isVoxelBreached(cell.integrity),
        );
    const { at } = nearest(engine);
    stand(at);
    operator((ctx) => {
      damageComponent(ctx, shipId, `mount:${engine}`, 1e6, false);
      // Existing zero-health drives must still accept the old rescue
      // patch. A drive lost after the upgrade leaves an empty socket.
      const row = ctx.db.shipComponentDamage.id.find(
        `${shipId}|mount:${engine}`,
      )!;
      expect(row.state).toBe("detached");
      ctx.db.shipComponentDamage.id.update({ ...row, state: "destroyed" });
      applyShipVoxelDamage(ctx, shipId, {
        ...{ deckIndex: 0, x: at[0], y: at[1] + 1, z: 0.5 },
        ...{ radiusM: VOXEL_SIZE_M / 2, damage: 1, maxCells: 1 },
      });
    });
    expect(harm().performance).toBe(0);
    patch(`mount:${engine}`);
    expect(harm().performance).toBeGreaterThan(0);
    patch(holes()[0].id);
    expect(holes()).toEqual([]);

    // Home, with the patched engine.
    const { systemId } = ship.motion();
    operator((ctx) => {
      ctx.db.stationPlanHost.insert({
        ...{ stationId: "k", planId: KEYSTONE_PLAN.id, name: "Keystone" },
        planRevision: KEYSTONE_PLAN.revision,
        systemId,
        ...{ factionId: "", stage: "public", ...HOST },
        ...{ revision: 1n, updatedMicros: 0n },
      });
      setUpShelves(ctx, "k", KEYSTONE_PLAN.id);
      for (const shelf of [...ctx.db.stationShopStock.iter()])
        if (/-ingot$/.test(shelf.definitionId))
          ctx.db.stationShopStock.id.update({ ...shelf, quantity: 500 });
      changeMoney(ctx, ctx.db.character.id.find(characterId)!, {
        ...{ currency: CREDITS, delta: 100_000n, reason: "test" },
        operationId: "pay",
      } as never);
    });
    stand(prefabPilotPose(prefabFlightModel(doc, catalog).station!).approach);
    ship.helm(true);
    const still = { vx: 0, vy: 0, omega: 0 };
    ship.move({ x: HOST.x, y: HOST.y + 400, ...still });
    ship.stepWorldTicks(2);
    run(pilot.auth, (ctx) =>
      worldModule.requestStationBerth(ctx, {
        ...{ stationId: "k", berthId: "", operationId: "ask" },
      }),
    );
    const berth = () => db.stationBerthClaim.shipId.find(shipId);
    const { toX, toY, toHeading } = berth(),
      [c, s] = [Math.cos(HOST.heading), Math.sin(HOST.heading)];
    ship.move({
      x: HOST.x + toX * c - toY * s,
      y: HOST.y + toX * s + toY * c,
      heading: toHeading + HOST.heading,
      ...still,
    });
    seconds(25);
    expect(berth()).toMatchObject({ phase: "docked", doorOpened: true });

    const [offer] = (worldModule.ownRepairOffer as any)(
      ship.harness.viewContext(pilot.auth),
    );
    expect(offer).toMatchObject({ repairs: 2, affordable: 2 });
    run(pilot.auth, (ctx) =>
      worldModule.buyShipRepair(ctx, {
        ...{ shipId, stationId: "k", mostCredits: offer.credits },
        operationId: "mend",
      }),
    );
    const buildAll = () => {
      for (let i = 0; i < 99 && db.shipBuildQueue.shipId.find(shipId); i++) {
        ship.advanceMicros(20_000_000n);
        const wake = db.shipBuildWake.shipId.find(shipId)!;
        operator((ctx) => worldModule.wakeShipBuildQueue(ctx, { wake }));
      }
    };
    buildAll();
    expect(harm() ?? undefined).toBeUndefined();
    expect([...db.shipVoxelDamage.by_ship.filter(shipId)]).toEqual([]);

    // A fighter gets another nose, other wings and another drive at the counter of the yard, and in
    // the same order a cable of its own from a gun to the new engine.
    if (fighterModules(doc)) {
      ship.helm(false);
      const now = shipPrefabBinding(db, shipId)!,
        modules = (
          [
            ["nose", "crown"],
            ["wings", "kite"],
            ["drive", "choir"],
          ] as const
        ).map(([slot, to]): VesselCommand => ({
          ...{ do: "module", slot, to, id: `mine-${slot}` },
        })),
        rules = { catalog, profile: PLAYER_PROFILE },
        swapped = editVessel(now.doc, modules, rules);
      if (!swapped.ok) throw Error(swapped.problems[0]!.text);
      const laid = editDesignLines(
        swapped.document,
        {
          ...{ do: "lay-line", kind: "power", corners: [] },
          ...{ from: "mount:gun-p", to: "mount:mine-drive-main" },
        },
        catalog,
      );
      if ("refusal" in laid) throw Error(laid.refusal);
      const lines = laid.document.serviceLines!,
        commands: VesselCommand[] = [...modules, { do: "under-floor", lines }],
        planned = editVessel(now.doc, commands, rules);
      if (!planned.ok) throw Error(planned.problems[0]!.text);
      const order = shipOrder(now.doc, planned.document, catalog),
        { required } = buildOrderMaterials(order, catalog, () => 0),
        { deck, wing, desks } = shopLayout(
          { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
          stationShop(SHIP_BUILD_SHOP_ID)!,
        )!,
        [x, y] = wingToStation(
          KEYSTONE_PLAN.wings.find((w) => w.id === wing)!,
          desks[0]!.at,
        );
      operator((ctx) => {
        const actor = ctx.db.character.id.find(characterId)!;
        for (const [id, n] of Object.entries(required))
          keepFreight(ctx, actor, "k", id, "common", n, Infinity);
        expect(placeOnStation(ctx, characterId, "k", { deck, x, y })).toBe(
          true,
        );
      });
      const { revision } = db.constructionInstance.id.find(shipId);
      run(pilot.auth, (ctx) =>
        worldModule.startShipBuildQueue(ctx, {
          ...{ shipId, expectedInstanceRevision: revision },
          ...{ commandsJson: JSON.stringify(commands), operationId: "swap" },
        }),
      );
      buildAll();
      const { doc: built } = shipPrefabBinding(db, shipId)!;
      expect(fighterModules(built)).toEqual({
        ...{ nose: "crown", wings: "kite", drive: "choir" },
      });
      // The yard gives the new engine a name of its own, and the cable still ends there.
      const engine = built.mounts.find((m) => /-main$/.test(m.id))!.id;
      expect(engine).not.toContain("mine");
      expect(
        designLines(built, catalog.revision)
          .routes.filter((line) => line.networkKind === "power")
          .map((line) => [line.fromNodeId, line.toNodeId]),
      ).toContainEqual(["mount:gun-p", `mount:${engine}`]);
      // The guns are the ones it had.
      expect(built.mounts.filter((m) => /^gun-/.test(m.id))).toHaveLength(2);
      expect(
        exteriorSwapsOf(
          db.shipExterior.shipId.find(shipId).publishedExteriorAssetId,
        ),
      ).toMatchObject({ wings: "kite" });
      operator((ctx) => void returnToShip(ctx, characterId));
      ship.stepWorldTicks(2);
      stand(
        prefabPilotPose(prefabFlightModel(built, catalog).station!).approach,
      );
      ship.helm(true);
    }

    ship.stepWorldTicks(2);
    run(pilot.auth, (ctx) =>
      worldModule.leaveStationBerth(ctx, { operationId: "leave" }),
    );
    // The lift takes it up to the pad.
    seconds(20);
    seconds(12, -1);
    expect(berth() ?? undefined).toBeUndefined();
    seconds(6);
    seconds(4, 1);
    expect(speed()).toBeGreaterThan(10);
  },
  120_000,
);
