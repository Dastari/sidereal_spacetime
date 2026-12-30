import { afterEach, expect, test, vi } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { DEVELOPER_STATION_REVISION_BASE } from "@sidereal/sim/station-draft";
import * as systemSpace from "@sidereal/sim/system-space";
import { REST_SAFETY_INTERVAL_TICKS, shipRestSlot } from "./ship-rest";
import { WORLD_TICK_MICROS } from "./module-test-harness";
import * as worldModule from "./index";
import { publishStationPlan } from "./developer-draft-station";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { pilotedShip } from "./pilot-test-support";
import { berthAhead, berthBehind } from "./ship-dock-pilot";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { poseOf } from "./station-plan-host";
import { stationToWorld } from "@sidereal/sim/station-docking";

afterEach(() => vi.restoreAllMocks());

const STATION = "dock-keystone";
/** A pilot at the helm, Keystone 1 km away, and a berth granted. */
function near(
  subject: string,
  berthId: string,
  dockingControl = true,
  revision = KEYSTONE_PLAN.revision,
) {
  const ship = pilotedShip(subject),
    { db, shipId, run, pilot } = ship,
    here = ship.motion();
  let n = 0;
  const id = () => `${subject}-${++n}-dock`;
  ship.operator((ctx) => {
    // As the station designer publishes it.
    if (!dockingControl)
      publishStationPlan(
        ctx as never,
        { id: "dock-draft" },
        { ...KEYSTONE_PLAN, dockingControl },
        "keystone",
        id(),
      );
    worldModule.operatorPlaceStation(ctx, {
      ...{ operationId: id(), stationId: STATION, planId: "keystone" },
      ...{
        planRevision: dockingControl
          ? revision
          : DEVELOPER_STATION_REVISION_BASE + 1,
        systemId: here.systemId,
        name: "Keystone",
      },
      ...{ factionId: "federation", stage: "testers", heading: 0.4 },
      ...{ x: here.x - 900, y: here.y - 450 },
    });
    worldModule.operatorSetStationTester(ctx, {
      ...{ operationId: id(), characterId: ship.characterId, allowed: true },
    });
  });
  const ask = () =>
    run(pilot.auth, (ctx) =>
      worldModule.requestStationBerth(ctx, {
        ...{ stationId: STATION, berthId, operationId: id() },
      }),
    );
  const dock = () =>
    run(pilot.auth, (ctx) =>
      worldModule.dockShipAutopilot(ctx, { sequence: ship.next() }),
    );
  const undock = () =>
    run(pilot.auth, (ctx) =>
      worldModule.undockShipAutopilot(ctx, {
        ...{ sequence: ship.next(), operationId: id() },
      }),
    );
  let blockingShip: string | undefined;
  /** Move the same ship and pilot when a second position is needed. */
  const other = (front?: readonly [number, number]) => {
    const otherId = (blockingShip ??= ship.enterPlayer(
        ship.connectDevPlayer(`${subject}-other`),
        "Other",
      ).shipId),
      order = db.shipAutopilot.shipId.find(shipId)!,
      [x, y] = front ?? [order.goalX, order.goalY];
    ship.operator((ctx) => {
      const at = shipMotionOf<ShipMotionRow>(ctx.db, otherId)!,
        { cellX, cellY } = spatialCell({ x, y });
      saveShipMotion(ctx.db, {
        ...{ ...at, x, y, vx: 0, vy: 0, omega: 0 },
        ...{ cellX: BigInt(cellX), cellY: BigInt(cellY) },
      });
    });
  };
  /** Where every ship of this berth stands before it goes in. */
  const front = () => {
    const { host, run } = berthBehind({ db } as never, shipId)!;
    return stationToWorld(poseOf(host), run.front);
  };
  const way = () => berthAhead({ db } as never, shipId)!;
  return {
    ...ship,
    ...{ way, id, ask, dock, undock, other, front },
    claim: () => db.stationBerthClaim.shipId.find(shipId),
    order: () => db.shipAutopilot.shipId.find(shipId),
    /** Steps until this holds, and says after how many seconds. */
    until(done: () => boolean, seconds: number) {
      for (let i = 0; i < seconds * 20; i++) {
        if (done()) return i / 20;
        ship.stepWorldTicks(1);
      }
      throw Error(
        `Not within ${seconds} s: ${JSON.stringify([ship.motion(), db.shipAutopilot.shipId.find(shipId)], (_, v) => (typeof v === "bigint" ? String(v) : v))}`,
      );
    },
  };
}

test("a loaded ship flies to its berth by itself, also with nobody in the seat", () => {
  const ship = near("dock-loaded", "N2"),
    mass = () =>
      ship.db.constructionFlightCompiled.shipId.find(ship.shipId)!.massKg,
    before = mass();
  ship.operator((ctx) => {
    const holds = new Set(
        [...ctx.db.inventoryContainerScope.iter()]
          .filter(({ instanceId }) => instanceId === ship.shipId)
          .map(({ containerId }) => containerId),
      ),
      item = [...ctx.db.inventoryItem.iter()].find((i) =>
        holds.has(i.containerId),
      )!;
    ctx.db.inventoryItem.id.update({ ...item, quantity: 10_000 });
    markShipFlightDirty(ctx, ship.shipId);
  });
  ship.stepWorldTicks(10);
  expect(mass()).toBeGreaterThan(before * 2);
  expect(ship.dock).toThrow("Ask the station for a berth first");
  ship.ask();
  ship.dock();
  ship.stepWorldTicks(40);
  expect(ship.order()).toMatchObject({ active: true, stage: "Docking" });
  ship.helm(false);
  // First through the gate of the lane, which the order remembers.
  expect(ship.order()!.legX).toBeDefined();
  ship.until(() => ship.order()!.legX === undefined, 250);
  expect(ship.claim()).toMatchObject({ phase: "assigned" });
  ship.until(() => ship.claim()?.phase !== "assigned", 200);
  expect(ship.claim()).toMatchObject({ phase: "clamping", berthId: "N2" });
  expect(ship.order()).toMatchObject({ active: false, reason: "Docked" });

  // And out again, also with nobody in the seat.
  expect(ship.undock).toThrow();
  ship.until(() => !!ship.claim()?.collarOut, 40);
  ship.helm(true);
  const front = ship.front();
  ship.undock();
  ship.helm(false);
  expect(ship.claim()).toMatchObject({ phase: "releasing" });
  ship.until(() => !ship.order()!.active, 150);
  expect(ship.order()!.reason).toBe("Clear of the station");
  const end = ship.motion();
  expect(end).toMatchObject({ vx: 0, vy: 0, omega: 0 });
  // Not where the next ship has to stand for this berth (#2479).
  expect(Math.hypot(end.x - front[0], end.y - front[1])).toBeGreaterThan(50);
  expect(ship.claim()).toBeFalsy();
}, 180_000);

test("it also flies to a landing pad, waits below until the pad is up, and flies out", () => {
  const ship = near("dock-pad", "P1");
  ship.ask();
  ship.dock();
  ship.until(() => ship.claim()?.phase === "docked", 300);
  // The pad is up again, so the key of the claim is no longer its berth.
  ship.until(
    () =>
      !!ship.claim()?.collarOut && ship.claim()!.berthKey !== `${STATION}/P1`,
    40,
  );
  ship.undock();
  ship.until(() => ship.claim()?.phase === "rising", 20);
  expect(ship.order()).toMatchObject({ active: true, leaves: true });
  ship.until(() => !ship.order()!.active, 150);
  expect(ship.order()!.reason).toBe("Clear of the station");
  expect(ship.claim()).toBeFalsy();
}, 180_000);

test("ships that stand where it lines up and where it is let go do not close the gate (#2479)", () => {
  const ship = near("gate-taken", "P2"),
    way = () => berthBehind({ db: ship.db } as never, ship.shipId)!,
    world = (p: readonly [number, number]) =>
      stationToWorld(
        poseOf(ship.db.stationPlanHost.stationId.find(STATION)!),
        p,
      );
  ship.ask();
  ship.dock();
  // Somebody stands exactly where it has to line up for the gate.
  const [gateX, gateY] = [ship.order()!.legX!, ship.order()!.legY!],
    run = ship.way().run,
    line = world([
      run.gate!.at[0] - run.gate!.dir[0] * run.gate!.beforeM,
      run.gate!.at[1] - run.gate!.dir[1] * run.gate!.beforeM,
    ]);
  expect(Math.hypot(gateX - line[0], gateY - line[1])).toBeCloseTo(
    run.gate!.beforeM,
  );
  ship.other(line);
  ship.until(() => !!ship.claim()?.collarOut, 400);

  // And the best place to be let go is taken.
  const taken = world(way().run.away[0]!),
    front = ship.front();
  ship.undock();
  ship.other(taken);
  ship.until(() => !ship.order()!.active, 200);
  expect(ship.order()!.reason).toBe("Clear of the station");
  const { x, y } = ship.motion();
  for (const p of [taken, front, line])
    expect(Math.hypot(x - p[0], y - p[1])).toBeGreaterThan(24);
}, 240_000);

test("on the way out it waits for a ship before it, and a flight key takes over", () => {
  const ship = near("undock-blocked", "N2");
  ship.ask();
  ship.dock();
  ship.until(() => !!ship.claim()?.collarOut, 300);
  const front = ship.front();
  ship.undock();
  ship.other(front);
  ship.until(() => ship.order()!.stage === "Waiting", 30);
  const { x, y } = ship.motion();
  ship.stepWorldTicks(200);
  expect(Math.hypot(ship.motion().x - x, ship.motion().y - y)).toBeLessThan(5);
  ship.intent(0, 0.5);
  expect(ship.order()).toMatchObject({
    ...{ active: false, reason: "Manual control", leaves: false },
  });
  // It has left the clamps, and may still ask to be flown out (#2479).
  expect(ship.claim()).toMatchObject({ phase: "departing" });
  ship.undock();
  expect(ship.order()).toMatchObject({
    ...{ active: true, stage: "Undocking", leaves: true },
  });
}, 180_000);

test("a flight key takes over at once, and it says why it ends without the pilot", () => {
  const ship = near("dock-ends", "N2");
  ship.ask();
  ship.dock();
  ship.until(() => Math.hypot(ship.motion().vx, ship.motion().vy) > 10, 40);
  ship.intent(0, 0);
  expect(ship.order()!.active).toBe(true);
  ship.intent(0, 0.5);
  expect(ship.order()).toMatchObject({
    active: false,
    reason: "Manual control",
  });
  expect(ship.claim()).toMatchObject({ phase: "assigned" });

  // The berth is given up under way.
  ship.dock();
  ship.stepWorldTicks(20);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.cancelStationBerth(ctx, { operationId: ship.id() }),
  );
  ship.until(() => !ship.order()!.active, 60);
  expect(ship.order()!.reason).toBe("Berth N2 is no longer kept");
  expect(ship.motion()).toMatchObject({ vx: 0, vy: 0, omega: 0 });
}, 120_000);

test("a station without docking control keeps the berth, and does not fly the ship", () => {
  const ship = near("dock-no-control", "N2", false);
  ship.ask();
  expect(ship.dock).toThrow("This station has no docking control");
  expect(ship.undock).toThrow("Your ship is not docked");
  expect(ship.order()?.active ?? false).toBe(false);
  expect(ship.claim()).toMatchObject({ phase: "assigned" });
}, 120_000);

test("it waits before a ship that stands in its berth, and gives up after a while", () => {
  const ship = near("dock-blocked", "N2");
  ship.ask();
  ship.dock();
  ship.other();
  ship.until(() => ship.order()!.stage === "Waiting", 250);
  const waited = ship.until(() => !ship.order()!.active, 100);
  expect(waited).toBeGreaterThan(39);
  expect(ship.order()!.reason).toBe("The way is blocked");
  expect(ship.claim()).toMatchObject({ phase: "assigned" });
}, 120_000);

test.each([true, false])(
  "a ship waiting 53 m from P1 stays at rest when distant rocks exhaust contacts (pilot seated: %s)",
  (seated) => {
    const ship = near("idle-p1", "P1");
    const { x, y, systemId } = ship.motion();
    ship.ask();
    // The pad centre is (27, -3) and faces west. The station turns 0.4 radians.
    ship.move({
      x: x - 900 - 26 * Math.cos(0.4) + 3 * Math.sin(0.4),
      y: y - 450 - 26 * Math.sin(0.4) - 3 * Math.cos(0.4),
      vx: 0,
      vy: 0,
      omega: 0,
    });
    if (!seated) ship.helm(false);
    ship.stepWorldTicks(12);
    const key = ship.db.shipRest.shipId.find(ship.shipId)?.flightKey;
    expect(key).toBeTruthy();
    const tick =
      ship.harness.clock.now().microsSinceUnixEpoch / WORLD_TICK_MICROS;
    const wait =
      (shipRestSlot(ship.shipId) +
        REST_SAFETY_INTERVAL_TICKS -
        (tick % REST_SAFETY_INTERVAL_TICKS) -
        1n) %
      REST_SAFETY_INTERVAL_TICKS;
    ship.stepWorldTicks(Number(wait));
    // An unrelated grazing pass consumes the island's contact budget
    // (same pair as the narrow-phase limit test in system-space).
    ship.operator((ctx) => {
      const rocks = [...ctx.db.systemBody.by_system.filter(systemId)].filter(
        (b) => b.kind === "asteroid",
      );
      for (const [i, rock] of rocks.slice(0, 2).entries()) {
        const x = 10000 - (i ? 2.001 : 1) * Math.SQRT1_2,
          y = 10000 + (i ? 2.001 : -1) * Math.SQRT1_2,
          v = i ? 0 : 1000 * Math.SQRT1_2;
        const { cellX, cellY } = spatialCell({ x, y });
        ctx.db.systemBody.id.update({ ...rock, radius: 1, massKg: 1000 });
        ctx.db.bodyWorldMotion.bodyId.update({
          ...ctx.db.bodyWorldMotion.bodyId.find(rock.id)!,
          x,
          y,
          vx: v,
          vy: v,
          omega: 0,
          cellX: BigInt(cellX),
          cellY: BigInt(cellY),
        });
      }
    });
    const warning = vi.spyOn(console, "warn");
    const solve = vi.spyOn(systemSpace, "stepSystemSpace");
    if (seated) ship.intent(0);
    ship.stepWorldTicks(1);
    expect(
      solve.mock.results.some(({ value }) => value.reason === "contact-budget"),
    ).toBe(true);
    expect(ship.db.shipRest.shipId.find(ship.shipId)).toMatchObject({
      flight: true,
      flightKey: key,
    });
    expect(warning).not.toHaveBeenCalledWith(
      expect.stringContaining(`ship=${ship.shipId} part=flight`),
    );
  },
  120_000,
);
