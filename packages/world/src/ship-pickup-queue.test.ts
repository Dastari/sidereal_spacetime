import {
  economySettings,
  withEconomyFactors,
} from "@sidereal/content/economy-factors";
import { expect, test, vi } from "vitest";
import { SenderError } from "spacetimedb/server";
import * as beam from "./ship-salvage-beam";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import { shipPrefabBinding } from "./ship-logic";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { layScrap } from "./salvage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { saveCharacter } from "./character-place";
import { FED_BASTION_PIN, SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { addGridCrate } from "./grid-storage-test-fixture";
import { stepShipPickups } from "./ship-pickup-queue";

function seat(
  harness: ReturnType<typeof createWorldTestContext>["harness"],
  shipId: string,
  session: TestSession,
) {
  const st = harness.db.station.shipId.find(shipId)!;
  harness.withReducerTx(session.auth, (ctx) => {
    worldModule.claimInputControl(ctx, {});
    const actor = [...ctx.db.character.iter()].find((c) =>
      c.owner.isEqual(ctx.sender),
    )!;
    saveCharacter(ctx, {
      ...actor,
      localX: st.localX,
      localY: st.localY,
    });
  });
  const flight = [
    ...worldModule.ownAuthoredFlights(harness.viewContext(session.auth)),
  ].find((row) => row.shipId === shipId)!;
  harness.withReducerTx(session.auth, (ctx) => {
    worldModule.enterAuthoredPilot(ctx, {
      stationId: flight.stationId,
      expectedStationRevision: flight.stationRevision,
      operationId: `seat-${Math.random()}`,
    });
  });
}
function setup(variant: "stock" | "twin" = "stock") {
  const w = createWorldTestContext(),
    { harness } = w,
    { db } = harness;
  w.configureStarterPrefab(
    variant === "twin"
      ? SHIP_PLAN_PINS.find((p) => p.prefabId === "fed.l.albatross-plan")!
      : FED_BASTION_PIN,
  );
  const pilot = w.connectDevPlayer("pickup-pilot");
  const { shipId } = w.enterPlayer(pilot, "Pilot");
  w.stepWorldTicks(2);
  seat(harness, shipId, pilot);
  // Recompiling the flight requires a real deck and a scoped inventory root.
  // Count delivery to exactly one eligible hold in the two-projector test.
  if (variant === "twin") {
    for (const { id } of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      for (const item of [...db.inventoryItem.by_container.filter(id)])
        db.inventoryItem.id.delete(item.id);
      db.shipCargoContainer.id.delete(id);
      db.inventoryContainerScope.containerId.delete(id);
      db.inventoryContainer.id.delete(id);
    }
  }
  addGridCrate(db, shipId, "hold");
  const pose = db.shipWorldMotion.shipId.find(shipId)!;
  function pile(dx: number) {
    return harness.withReducerTx(pilot.auth, (ctx) => {
      layScrap(
        ctx,
        {
          sourceId: "wreck-" + dx,
          systemId: pose.systemId,
          x: pose.x + dx,
          y: pose.y,
          sourceName: "Scrap",
          theme: "riftjack",
          debris: "hull:400",
        },
        { "iron-ingot": 6 },
        24,
      );
      return [...ctx.db.salvageContainer.iter()].at(-1)!.id;
    });
  }
  const read = () =>
    [...worldModule.ownShipPickupQueue(harness.viewContext(pilot.auth))][0];
  const enqueue = (salvageIds: string[], drone = false) =>
    harness.withReducerTx(pilot.auth, (ctx) =>
      worldModule.orderShipPickups(ctx, { shipId, salvageIds, drone }),
    );
  const step = () => harness.withReducerTx(w.operatorAuth, stepShipPickups);
  const [projector] = salvageProjectors(shipPrefabBinding(db, shipId)!.doc);
  // The unstacked branch has one pull per projector. Run the same test
  // against the fitted emitter definition when integrated with #3203.
  const capacity =
    projector && "capacity" in projector
      ? (projector.capacity as { maximum: number }).maximum
      : 1;
  return { w, db, harness, shipId, pilot, pile, read, enqueue, step, capacity };
}
test(
  "visible explicit IDs only, deduplicated across methods, immediate dispatch and cancellation",
  { timeout: 40000 },
  () => {
    const { w, harness, db, shipId, pilot, pile, read, enqueue, step } =
      setup();
    const first = pile(60),
      second = pile(80),
      other = pile(90);
    enqueue(["not-in-view", first, first]);
    expect(read()).toMatchObject({
      remaining: [first],
      skipped: 1,
      status: "Tractor pulling",
    });
    expect(db.shipSalvageBeam.salvageId.find(first)).toBeTruthy();
    enqueue([first, second], true);
    expect(read()).toMatchObject({
      remaining: [first],
      total: 2,
      skipped: 2,
      reason: "This ship has no drone bay",
    });
    step();
    expect(db.shipSalvageDrone.salvageId.find(second)).toBeFalsy();
    expect(db.shipSalvageBeam.salvageId.find(other)).toBeFalsy();
    const outsider = w.connectDevPlayer("bystander");
    expect([
      ...worldModule.ownShipPickupQueue(harness.viewContext(outsider.auth)),
    ]).toEqual([]);
    expect(() =>
      harness.withReducerTx(outsider.auth, (ctx) =>
        worldModule.cancelShipPickups(ctx, { shipId }),
      ),
    ).toThrow();
    harness.withReducerTx(pilot.auth, (ctx) =>
      worldModule.cancelShipPickups(ctx, { shipId }),
    );
    expect(read()).toBeUndefined();
    expect(db.shipSalvageBeam.salvageId.find(first)).toBeTruthy();
    step();
    expect(db.shipSalvageDrone.salvageId.find(second)).toBeFalsy();
  },
);
test(
  "skips refusals, revisits visibility and stops after control loss",
  { timeout: 40000 },
  () => {
    const { db, shipId, pile, read, enqueue, step, capacity } = setup();
    const initial = Array.from({ length: capacity }, (_, i) =>
      pile(60 - i * 10),
    );
    const a = initial.at(-1)!,
      b = pile(70),
      c = pile(80),
      d = pile(90);
    enqueue([a], true);
    expect(read()).toMatchObject({
      remaining: [],
      skipped: 1,
      reason: "This ship has no drone bay",
    });
    enqueue([...initial, b, c, d]);
    expect(
      [...db.shipSalvageBeam.by_ship.filter(shipId)]
        .map((x) => x.salvageId)
        .sort(),
    ).toEqual([...initial].sort());
    db.shipSalvageBeam.salvageId.delete(a);
    db.salvageContainer.id.delete(b);
    step();
    expect(read()).toMatchObject({
      remaining: [...initial.slice(0, -1), c, d],
      reason: "No longer visible",
    });
    const id = db.shipPickupQueue.shipId.find(shipId)!.characterId;
    db.inputControl.characterId.delete(id);
    db.shipSalvageBeam.salvageId.delete(c);
    step();
    expect(read()).toBeUndefined();
    expect(db.shipSalvageBeam.salvageId.find(d)).toBeFalsy();
  },
);
test(
  "a single pickup does not re-dispatch while equipment is claimed and times out cleanly",
  { timeout: 40000 },
  () => {
    const { w, db, pile, read, enqueue, step } = setup();
    const id = pile(60);
    enqueue([id]);
    const first = db.shipSalvageBeam.salvageId.find(id);
    expect(first).toBeTruthy();
    w.advanceMicros(119_000_000n);
    step();
    expect(read()?.remaining).toEqual([id]);
    w.advanceMicros(1_000_000n);
    step();
    expect(read()).toMatchObject({ status: "Queue timed out", remaining: [] });
    expect(db.shipSalvageBeam.salvageId.find(id)).toEqual(first);
  },
);
test(
  "a pile staged aboard is processed once, not reported as skipped or added to the next order",
  { timeout: 40000 },
  () => {
    const { db, harness, w, shipId, pile, read, enqueue, step, capacity } =
      setup();
    const initial = Array.from({ length: capacity }, (_, i) =>
      pile(60 - i * 10),
    );
    const id = initial[0]!,
      next = pile(70);
    enqueue([...initial, next]);
    const rest = [...initial.slice(1), next];
    expect(db.shipSalvageBeam.salvageId.find(next)).toBeFalsy();
    db.shipSalvageBeam.salvageId.delete(id);
    db.salvageContainer.id.update({
      ...db.salvageContainer.id.find(id)!,
      shipId,
    });
    // A successful transfer changes the ship’s payload before the next
    // scheduled flight compilation. The old command stays under its own ID.
    harness.withReducerTx(w.operatorAuth, (ctx) =>
      markShipFlightDirty(ctx, shipId),
    );
    expect(db.constructionFlightDirty.shipId.find(shipId)).toBeTruthy();
    step();
    expect(read()).toMatchObject({ remaining: rest, reason: "", skipped: 0 });
    const claim = db.shipSalvageBeam.salvageId.find(next);
    expect(claim).toBeTruthy();
    expect(db.constructionFlightDirty.shipId.find(shipId)).toBeFalsy();
    step();
    enqueue([id, next]);
    expect(db.shipSalvageBeam.salvageId.find(id)).toBeFalsy();
    expect(db.shipSalvageBeam.salvageId.find(next)).toEqual(claim);
    expect(read()?.remaining).toEqual(rest);
  },
);

test(
  "a blocked direction cannot starve a later pickup or steal a slot twice",
  { timeout: 40000 },
  () => {
    const { db, shipId, pile, read, enqueue, step } = setup();
    const blocked = pile(60),
      free = pile(70);
    // Simulate the per-projector arc refusal, then use the actual equipment
    // reducer for both assignments. The queue never needs to know the arc.
    const dispatch = vi
      .spyOn(beam, "collectSalvage")
      .mockImplementationOnce((_ctx, args) => {
        expect(args.salvageId).toBe(blocked);
        throw new SenderError("The beam still has something");
      });
    try {
      enqueue([blocked, free, blocked]);
      expect(db.shipSalvageBeam.salvageId.find(free)).toBeTruthy();
      expect(db.shipSalvageBeam.salvageId.find(blocked)).toBeFalsy();
      expect(read()).toMatchObject({ remaining: [free, blocked], skipped: 0 });
      enqueue([free, blocked]);
      expect(dispatch).toHaveBeenCalledTimes(2);
      db.shipSalvageBeam.salvageId.delete(free);
      db.salvageContainer.id.delete(free);
      step();
      expect(dispatch).toHaveBeenCalledTimes(3);
      expect(db.shipSalvageBeam.salvageId.find(blocked)?.shipId).toBe(shipId);
      expect(read()).toMatchObject({ remaining: [blocked], skipped: 0 });
    } finally {
      dispatch.mockRestore();
    }
  },
);

test(
  "tracks simultaneous tractor and drone orders and frees them independently",
  { timeout: 40000 },
  () => {
    const { db, shipId, pile, read, enqueue, step } = setup("twin");
    const a = pile(60),
      b = pile(70),
      c = pile(80),
      d = pile(90);
    const drones = db.shipSalvageDrone.salvageId;
    enqueue([a]);
    enqueue([a, b, c, d, b], true);
    expect(read()).toMatchObject({
      remaining: [a, b, c, d],
      status: "Tractor pulling · 2 drones",
      skipped: 0,
    });
    const first = db.shipSalvageBeam.salvageId.find(a);
    expect(first?.shipId).toBe(shipId);
    const one = drones.find(b)!,
      two = drones.find(c)!;
    expect(one.slot).not.toBe(two.slot);
    expect(drones.find(d)).toBeFalsy();
    // The second slot starts a fresh trip. Only the first becomes free.
    const again = { ...two, startMicros: two.startMicros + 1n };
    drones.update(again);
    step();
    expect(drones.find(d)).toBeFalsy();
    drones.delete(b);
    db.salvageContainer.id.delete(b);
    step();
    expect(drones.find(d)?.slot).toBe(one.slot);
    expect(drones.find(c)).toEqual(again);
    expect(db.shipSalvageBeam.salvageId.find(a)).toEqual(first);
    expect(read()).toMatchObject({ remaining: [a, c, d], skipped: 0 });
    db.shipSalvageBeam.salvageId.delete(a);
    db.salvageContainer.id.delete(a);
    step();
    expect(read()).toMatchObject({
      remaining: [c, d],
      status: "2 drones",
      skipped: 0,
    });
  },
);

test(
  "two fitted projectors start together, backfill independently and transfer each load once",
  { timeout: 40000 },
  () => {
    const { db, shipId, pile, read, enqueue, step, harness, w } = setup("twin");
    const a = pile(60),
      b = pile(70),
      c = pile(80),
      outside = pile(90);
    const beams = () => [...db.shipSalvageBeam.by_ship.filter(shipId)];
    const cargo = () =>
      [...db.inventoryItem.by_container.filter("hold")].reduce(
        (sum, i) => sum + i.quantity,
        0,
      );
    const finish = (id: string) => {
      const claim = db.shipSalvageBeam.salvageId.find(id)!;
      db.shipSalvageBeam.salvageId.update({ ...claim, endMicros: 0n });
      harness.withReducerTx(w.operatorAuth, beam.stepShipSalvageBeams);
      step();
    };
    // Isolate direct hold intake from door routing. Keep the real mounts,
    // assignments, inventory transfer and flight mass recomputation.
    withEconomyFactors(
      {
        "setting:salvage-route:enabled": {
          price: economySettings
            .get("setting:salvage-route:enabled")!
            .factor(0),
        },
      },
      () => {
        enqueue([a, b, c, a]);
        expect(new Set(beams().map((job) => job.mountId)).size).toBe(2);
        expect(read()).toMatchObject({
          status: "2 pulling",
          remaining: [a, b, c],
          skipped: 0,
        });
        const first = db.shipSalvageBeam.salvageId.find(a);
        finish(b);
        expect(cargo()).toBe(6);
        expect(db.shipSalvageBeam.salvageId.find(a)).toEqual(first);
        expect(db.shipSalvageBeam.salvageId.find(c)).toBeTruthy();
        enqueue([a, b, c]);
        expect(read()?.remaining).toEqual([a, c]);
        finish(a);
        finish(c);
        step();
        expect(cargo()).toBe(18);
        expect(beams()).toHaveLength(0);
        expect(read()).toMatchObject({
          status: "Queue ended",
          remaining: [],
          total: 3,
          skipped: 0,
        });
        expect(db.salvageContainer.id.find(outside)).toBeTruthy();
      },
    );
  },
);
