import { expect, test } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PAD_PLAN as plan } from "@sidereal/content/station-plan";
import { contactOutline } from "./collision";
import {
  canDockItself,
  dockCommand,
  dockRun,
  gateAhead,
  undockCommand,
} from "./dock-pilot";
import { prefabEvaModel, rotate, type EvaShipModel } from "./eva";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { compilePrefabFlight } from "./prefab-handling";
import {
  berthFrame,
  captureProblem,
  fitBerth,
  shipBerths,
  shipDockProfile,
} from "./station-docking";
import { stationRigidBody } from "./station-hull";
import { stationStructure } from "./station-structure";
import { stepSystemSpace } from "./system-space";

const catalog = defaultPrefabComponentCatalog(),
  station = stationRigidBody(stationStructure("keystone", plan.revision)!, {
    ...{ id: "station", x: 0, y: 0, heading: 0 },
  });

/** Real thrusters and the solid station, from a start until the clamps take the ship; without one,
 * out of the berth until it is clear. */
function fly(
  prefabId: string,
  berthId: string,
  start?: readonly [x: number, y: number],
) {
  const ship = prefabById(prefabId)!,
    { mass, actuators, envelope } = compilePrefabFlight(ship, catalog),
    model = prefabEvaModel(ship, catalog) as EvaShipModel,
    profile = shipDockProfile(model, ship.sizeClass),
    fitted = fitBerth(plan, berthId, profile);
  if (!fitted.ok) throw Error("does not fit");
  const run = dockRun(plan, fitted.fit, model.radiusM, profile)!,
    frame = berthFrame(
      plan,
      shipBerths(plan).find(({ id }) => id === berthId)!,
    ),
    hull = {
      ...{ id: "ship", massKg: mass.massKg, inertia: mass.inertiaKgM2 },
      ...{ radius: model.radiusM, halfLength: 0 },
      ...{ outline: contactOutline(model) },
      ...{ authoredMidpointX: 0, authoredMidpointY: 0 },
      ...{ lateralOffset: -mass.centerX, longitudinalOffset: -mass.centerY },
    };
  const { pose } = run.fit,
    out = !start,
    middleAt = rotate([mass.centerX, mass.centerY], pose.heading);
  let at = start
      ? { x: start[0], y: start[1], vx: 3, vy: -2, heading: 1, omega: 0 }
      : {
          ...{ x: pose.x + middleAt[0], y: pose.y + middleAt[1] },
          ...{ vx: 0, vy: 0, heading: pose.heading, omega: 0 },
        },
    impacts = 0,
    // How far beside its middle the ship came through the gate, in and out.
    gate = !!start && gateAhead(plan, run, [...start]),
    before: number | undefined;
  const through: { way: "in" | "out"; besideM: number }[] = [];
  for (let tick = 0; tick < 400 * 20; tick++) {
    const middle = rotate([mass.centerX, mass.centerY], at.heading),
      motion = { ...at, x: at.x - middle[0], y: at.y - middle[1] };
    if (run.gate) {
      const { at: g, dir } = run.gate,
        x = motion.x - g[0],
        y = motion.y - g[1],
        ahead = x * dir[0] + y * dir[1],
        besideM = Math.abs(dir[0] * y - dir[1] * x);
      if (before !== undefined && before < 0 !== ahead < 0 && besideM < 20)
        through.push({ way: ahead < 0 ? "out" : "in", besideM });
      before = ahead;
    }
    const leaving = out && undockCommand(run, motion, envelope);
    if (leaving ? leaving.clear : !captureProblem(frame, run.fit, motion))
      return { impacts, seconds: tick / 20, through };
    const command =
        leaving || dockCommand(run, motion, envelope, undefined, gate),
      { vx, vy, heading } = command;
    if ("passed" in command && command.passed) gate = false;
    const step = stepSystemSpace(
      [{ ...hull, ...at }, station],
      [
        {
          ...{ bodyId: "ship", enabled: true },
          intent: { throttle: 0, turn: 0 },
          desired: { vx, vy, heading },
          ...{ mass, actuators, profile: PREFAB_FLIGHT_PROFILE, envelope },
          ...{ maxForwardSpeed: 30, maxReverseSpeed: 10 },
        },
      ],
    );
    impacts += step.impacts;
    at = step.bodies.find(({ id }) => id === "ship")!;
  }
  throw Error(`Not there: ${JSON.stringify(at)}`);
}

/** The gates it comes through: a lane for one way is left at its other end. */
const IN = { in: ["in"], out: [] as string[] },
  BOTH = { in: ["in"], out: ["out"] },
  NONE = { in: [], out: [] };
test.each([
  ["the small starter ship to a side berth", "fed.s.wren", "N2", IN],
  ["the small starter ship into a hangar", "fed.s.wren", "H2", IN],
  ["a large ship to a side berth", "fed.l.bastion", "L1", BOTH],
  // It is too wide for the gate.
  ["the ship with the weakest thrusters into a hangar", "rj.l.maw", "H1", NONE],
  ["the small starter ship to a landing pad", "fed.s.wren", "P1", IN],
  ["a large ship to a landing pad", "fed.l.bastion", "P2", IN],
  ["a ship that is weak to the side to a landing pad", "ind.m.mule", "P1", IN],
])(
  "%s, from both sides through the gate and out again, without touching the station",
  (_, ship, berth, gates) => {
    for (const [x, y] of [
      [900, 900],
      [-700, -300],
    ] as const) {
      const way = fly(ship, berth, [x, y]);
      expect(way.impacts).toBe(0);
      expect(way.through.map(({ way }) => way)).toEqual(gates.in);
      for (const { besideM } of way.through) expect(besideM).toBeLessThan(1);
    }
    const out = fly(ship, berth);
    expect(out.impacts).toBe(0);
    expect(out.seconds).toBeLessThan(gates.out.length ? 120 : 60);
    expect(out.through.map(({ way }) => way)).toEqual(gates.out);
    for (const { besideM } of out.through) expect(besideM).toBeLessThan(1);
  },
  60_000,
);

test("a ship that is past the gate on its lane, or among the berths, does not go back to it", () => {
  const ship = prefabById("fed.s.wren")!,
    model = prefabEvaModel(ship, catalog) as EvaShipModel,
    profile = shipDockProfile(model, ship.sizeClass),
    fitted = fitBerth(plan, "P1", profile);
  if (!fitted.ok) throw Error("does not fit");
  const run = dockRun(plan, fitted.fit, model.radiusM, profile)!;
  expect(gateAhead(plan, run, [-300, 84])).toBe(true);
  expect(gateAhead(plan, run, [-160, 80])).toBe(true);
  expect(gateAhead(plan, run, [500, 84])).toBe(true);
  expect(gateAhead(plan, run, [-100, 80])).toBe(false);
  expect(gateAhead(plan, run, [-40, 0])).toBe(false);
});

test("a ship without thrust to one side cannot dock by itself", () => {
  const { envelope } = compilePrefabFlight(PREFAB_SHIPS[0]!, catalog);
  expect(canDockItself(envelope)).toBe(true);
  expect(canDockItself({ ...envelope, left: 0 })).toBe(false);
});
