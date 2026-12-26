import { afterEach, expect, test, vi } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { DEVELOPER_STATION_REVISION_BASE } from "@sidereal/sim/station-draft";
import * as worldModule from "./index";
import { publishStationPlan } from "./developer-draft-station";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { pilotedShip } from "./pilot-test-support";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";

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
  /** Another ship stands where this one flies to. */
  const other = () => {
    const { shipId: otherId } = ship.enterPlayer(
        ship.connectDevPlayer(`${subject}-other`),
        "Other",
      ),
      { goalX: x, goalY: y } = db.shipAutopilot.shipId.find(shipId)!;
    ship.operator((ctx) => {
      const at = shipMotionOf<ShipMotionRow>(ctx.db, otherId)!,
        { cellX, cellY } = spatialCell({ x, y });
      saveShipMotion(ctx.db, {
        ...{ ...at, x, y, vx: 0, vy: 0, omega: 0 },
        ...{ cellX: BigInt(cellX), cellY: BigInt(cellY) },
      });
    });
  };
  return {
    ...ship,
    ...{ id, ask, dock, undock, other },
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
  const at = ship.motion();
  ship.undock();
  ship.helm(false);
  expect(ship.claim()).toMatchObject({ phase: "releasing" });
  ship.until(() => !ship.order()!.active, 150);
  expect(ship.order()!.reason).toBe("Clear of the station");
  const end = ship.motion();
  expect(end).toMatchObject({ vx: 0, vy: 0, omega: 0 });
  expect(Math.hypot(end.x - at.x, end.y - at.y)).toBeGreaterThan(60);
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

test("on the way out it waits for a ship before it, and a flight key takes over", () => {
  const ship = near("undock-blocked", "N2");
  ship.ask();
  ship.dock();
  ship.until(() => !!ship.claim()?.collarOut, 300);
  ship.undock();
  ship.other();
  ship.until(() => ship.order()!.stage === "Waiting", 30);
  const { x, y } = ship.motion();
  ship.stepWorldTicks(200);
  expect(Math.hypot(ship.motion().x - x, ship.motion().y - y)).toBeLessThan(5);
  ship.intent(0, 0.5);
  expect(ship.order()).toMatchObject({
    ...{ active: false, reason: "Manual control", leaves: false },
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

test("a pilot waiting 53 m from the middle of P1 across flight rechecks", () => {
  const ship = near("idle-p1", "P1");
  const { x, y } = ship.motion();
  ship.ask();
  // The pad centre is (27, -3) and faces west. The station turns 0.4 radians.
  ship.move({
    x: x - 900 - 26 * Math.cos(0.4) + 3 * Math.sin(0.4),
    y: y - 450 - 26 * Math.sin(0.4) - 3 * Math.cos(0.4),
    vx: 0,
    vy: 0,
    omega: 0,
  });
  const warning = vi.spyOn(console, "warn");
  for (let i = 0; i < 110; i++) {
    ship.intent(0);
    ship.stepWorldTicks(9);
  }
  expect(warning).not.toHaveBeenCalledWith(
    expect.stringContaining(`ship=${ship.shipId} part=flight`),
  );
}, 120_000);
