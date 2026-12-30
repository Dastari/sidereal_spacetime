import { expect, test } from "vitest";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { layScrap } from "./salvage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { saveCharacter } from "./character-place";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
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
function setup() {
  const w = createWorldTestContext(),
    { harness } = w,
    { db } = harness;
  w.configureStarterPrefab(FED_BASTION_PIN);
  const pilot = w.connectDevPlayer("pickup-pilot");
  const { shipId } = w.enterPlayer(pilot, "Pilot");
  w.stepWorldTicks(2);
  seat(harness, shipId, pilot);
  // Recompiling the flight requires a real deck and a scoped inventory root.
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
  return { w, db, harness, shipId, pilot, pile, read, enqueue, step };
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
    expect(read()?.remaining).toEqual([first, second]);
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
    const { db, shipId, pile, read, enqueue, step } = setup();
    const a = pile(60),
      b = pile(70),
      c = pile(80),
      d = pile(90);
    enqueue([a], true);
    expect(read()).toMatchObject({
      remaining: [],
      skipped: 1,
      reason: "This ship has no drone bay",
    });
    enqueue([a, b, c, d]);
    db.shipSalvageBeam.salvageId.delete(a);
    db.salvageContainer.id.delete(b);
    step();
    expect(read()).toMatchObject({
      remaining: [c, d],
      status: "Tractor pulling",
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
    const { db, harness, w, shipId, pile, read, enqueue, step } = setup();
    const id = pile(60),
      next = pile(70);
    enqueue([id, next]);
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
    expect(read()).toMatchObject({ remaining: [next], reason: "", skipped: 0 });
    const claim = db.shipSalvageBeam.salvageId.find(next);
    expect(claim).toBeTruthy();
    expect(db.constructionFlightDirty.shipId.find(shipId)).toBeFalsy();
    step();
    enqueue([id, next]);
    expect([...db.shipSalvageBeam.by_ship.filter(shipId)]).toEqual([claim]);
    expect(read()?.remaining).toEqual([next]);
  },
);
