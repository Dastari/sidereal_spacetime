import { expect, it } from "vitest";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { saveCharacter } from "./character-place";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { addCargoCrate } from "./grid-storage-test-fixture";
import { layScrap } from "./salvage";
import { stepShipSalvageDrones } from "./ship-salvage-drone";

it(
  "the computer assigns one free drone per pickup and drops orders on core loss",
  { timeout: 60000 },
  () => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    w.configureStarterPrefab(FED_BASTION_PIN);
    const pilot = w.connectDevPlayer("dispatch-pilot");
    const { shipId } = w.enterPlayer(pilot, "Pilot");
    const { session, repairBayDeviceId } = w.upgradeBastionToRepairBay(
      pilot,
      shipId,
    );
    w.stepWorldTicks(2);
    const seat = db.station.shipId.find(shipId)!;
    harness.withReducerTx(session.auth, (ctx) => {
      world.claimInputControl(ctx, {});
      const actor = ctx.db.character.id.find(
        ctx.db.activeCharacterSession.owner.find(session.identity)!.characterId,
      )!;
      saveCharacter(ctx, {
        ...actor,
        localX: seat.localX,
        localY: seat.localY,
      });
    });
    const flight = [
      ...world.ownAuthoredFlights(harness.viewContext(session.auth)),
    ].find((f) => f.shipId === shipId)!;
    harness.withReducerTx(session.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "dispatch-seat",
      }),
    );
    addCargoCrate(db, shipId, "dispatch-crate");
    const at = db.shipWorldMotion.shipId.find(shipId)!;
    const pile = (x: number) => {
      const sourceId = "scrap-" + x;
      harness.withReducerTx(session.auth, (ctx) =>
        layScrap(
          ctx,
          {
            sourceId,
            systemId: at.systemId,
            x: at.x + x,
            y: at.y,
            sourceName: "Scrap",
            theme: "riftjack",
            debris: "hull:400",
          },
          { "iron-ingot": 2 },
          24,
        ),
      );
      return [...db.salvageContainer.iter()].find(
        (p) => p.sourceId === sourceId,
      )!.id;
    };
    const first = pile(60),
      second = pile(110);
    const bay = {
      deviceId: repairBayDeviceId,
      shipId,
      mountId: "mount:repair",
      enabled: true,
      revision: 1n,
      stateJson: JSON.stringify({
        bay: {
          drones: [
            { slot: 0, phase: "welding", quality: "rare", itemLevel: 30 },
            { slot: 1, phase: "docked", quality: "common", itemLevel: 1 },
            { slot: 2, phase: "docked", quality: "rare", itemLevel: 30 },
          ],
        },
      }),
    };
    if (db.shipRepairBay.deviceId.find(repairBayDeviceId))
      db.shipRepairBay.deviceId.update(bay);
    else db.shipRepairBay.insert(bay);
    const send = (salvageId: string) =>
      harness.withReducerTx(session.auth, (ctx) =>
        world.collectSalvageByDrone(ctx, { salvageId, shipId }),
      );
    send(first);
    send(first);
    send(second);
    expect(db.shipSalvageDrone.salvageId.find(first)?.slot).toBe(2);
    expect(db.shipSalvageDrone.salvageId.find(second)?.slot).toBe(1);
    const power = db.shipPowerState.shipId.find(shipId)!;
    db.shipPowerState.shipId.update({ ...power, corePowered: false });
    harness.withReducerTx(session.auth, (ctx) => stepShipSalvageDrones(ctx));
    expect([...db.shipSalvageDrone.by_ship.filter(shipId)]).toHaveLength(0);
    expect(db.salvageContainer.id.find(first)).toBeTruthy();
    expect(() => send(first)).toThrow("Current pilot control required");
    expect(() =>
      harness.withReducerTx(session.auth, (ctx) =>
        world.collectSalvage(ctx, { shipId, salvageId: first }),
      ),
    ).toThrow("Current pilot control required");
    db.shipPowerState.shipId.update(power);
    harness.withReducerTx(session.auth, (ctx) => stepShipSalvageDrones(ctx));
    expect([...db.shipSalvageDrone.by_ship.filter(shipId)]).toHaveLength(0);
    send(first);
    expect(db.shipSalvageDrone.salvageId.find(first)?.slot).toBe(2);
  },
);
