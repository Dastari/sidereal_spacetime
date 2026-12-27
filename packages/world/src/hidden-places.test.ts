import { expect, test } from "vitest";
import { gateLook } from "@sidereal/content/jump-gates";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { WILD_GATES } from "@sidereal/content/wild-gates";
import { gatePlaceProblems } from "@sidereal/sim/gate-place";
import { gateParts, gateWait, gateWayOut } from "@sidereal/sim/jump-gate";
import * as worldModule from "./index";
import { FIND_M } from "./hidden-places";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { liveSystemMap } from "./system-map";

const [HOME, FAR] = WILD_GATES,
  LOOK = gateLook("wild")!,
  PARTS = WILD_GATES.flatMap((g) => gateParts(g.id, LOOK, g)).map(
    (p) => p.stationId,
  );

test("a wild gate is a mark without a name until somebody flies near, and then it leads to the other one", () => {
  const ship = pilotedShip("wild-gates", FED_WREN_PLAN_PIN),
    { db, pilot, shipId } = ship,
    view = <T>(name: string) =>
      (worldModule as unknown as Record<string, (ctx: object) => T[]>)[name]!(
        ship.harness.viewContext(pilot.auth),
      ),
    known = () => [
      ...view<{ gateId: string }>("visibleTransitGates").map((g) => g.gateId),
      ...view<{ stationId: string }>("visibleStations").map((s) => s.stationId),
    ],
    marks = () =>
      view<{ echoes: { channel: string; x: number; y: number }[] }>(
        "ownScannerPlot",
      )[0]!.echoes;
  let n = 0;
  const gates = (on: boolean) =>
    ship.operator((ctx) =>
      worldModule.operatorSetWildGates(ctx, {
        ...{ operationId: `wild-gates-${++n}`, on },
      }),
    );
  expect(() => gates(true)).toThrow("not open yet");
  ship.operator((ctx) =>
    worldModule.operatorOpenStarSystem(ctx, {
      ...{ operationId: "open-acubens", key: "acubens", open: true },
    }),
  );
  gates(true);
  expect(() => gates(true)).toThrow("stand already");
  ship.operator((ctx) => {
    for (const gate of WILD_GATES) {
      const doc = JSON.parse(liveSystemMap(ctx, gate.systemId).documentJson);
      expect(
        gatePlaceProblems(
          { ...gate, look: "wild" },
          { worlds: doc.bodies, gates: doc.gates },
        ),
      ).toEqual([]);
    }
  });

  // Far away there is nothing, nearer there is a mark, about where the gate is.
  const at = (m: number) => {
    ship.move({ x: HOME.x + m, y: HOME.y, vx: 0, vy: 0, omega: 0 });
    ship.stepWorldTicks(24);
  };
  expect([known(), marks()]).toEqual([[], []]);
  at(60_000);
  expect(known()).toEqual([]);
  expect(marks()).toMatchObject([{ channel: "EM" }]);
  const [mark] = marks(),
    off = Math.hypot(mark!.x - HOME.x, mark!.y - HOME.y);
  expect(off).toBeGreaterThan(0);
  expect(off).toBeLessThan(FIND_M);

  // Near enough to see its light: from now on both gates are known, and the mark is gone.
  at(FIND_M - 1000);
  expect(known()).toEqual(
    expect.arrayContaining([HOME.id, FAR.id, ...PARTS.slice(0, 2)]),
  );
  expect(marks()).toEqual([]);
  expect([...db.stationFound.iter()]).toHaveLength(PARTS.length);

  // It takes the ship to the other system, and lets go of it askew.
  const wait = gateWait(HOME, LOOK);
  ship.move({ ...wait, heading: HOME.heading, vx: 0, vy: 0, omega: 0 });
  ship.stepWorldTicks(2);
  expect(() => gates(false)).toThrow("A ship is at");
  ship.run(pilot.auth, (ctx) =>
    worldModule.requestShipTransit(ctx, {
      ...{ operationId: "through", gateId: HOME.id, shipId },
    }),
  );
  let ticks = 0;
  while (
    ++ticks < 900 &&
    db.transitGateState.gateId.find(HOME.id)!.phase !== "cooldown"
  )
    ship.stepWorldTicks(1);
  const out = gateWayOut(FAR),
    motion = ship.motion();
  expect(motion.systemId).toBe(ACUBENS.id);
  // A wild gate throws the ship out somewhere near its other end, never further than 5 km.
  expect(Math.hypot(motion.x - out.x, motion.y - out.y)).toBeLessThan(5_500);
  expect(Math.abs(motion.omega)).toBeGreaterThan(0.3);
  // The computer of the ship stops the spin.
  ship.stepWorldTicks(200);
  expect(Math.abs(ship.motion().omega)).toBeLessThan(0.05);

  // Taken away, with everything that somebody knew.
  // Not while somebody is there to see it; an empty ship does not keep the gates.
  ship.move({ x: FAR.x, y: FAR.y + 300, vx: 0, vy: 0, omega: 0 });
  expect(() => gates(false)).toThrow("A ship is at");
  for (const person of [...db.character.by_ship.filter(shipId)])
    db.character.id.update({ ...person, connected: false });
  gates(false);
  expect(
    [HOME_SYSTEM, ACUBENS.id].flatMap((id) => [
      ...db.transitGateStructure.by_system.filter(id),
      ...db.stationPlanHost.by_system.filter(id),
    ]),
  ).toEqual([]);
  expect([...db.stationFound.iter()]).toEqual([]);
}, 120_000);
