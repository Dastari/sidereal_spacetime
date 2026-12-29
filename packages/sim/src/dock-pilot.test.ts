import { expect, test } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  KEYSTONE_PLAN as plan,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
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

const catalog = defaultPrefabComponentCatalog();

/** Real thrusters and the solid station, from a start until the clamps take the ship; without one,
 * out of the berth until it is clear. */
function fly(
  prefabId: string,
  berthId: string,
  start?: readonly [x: number, y: number],
  port = plan,
  /** It stands still and looks this way, instead of coming along. */
  still?: number,
) {
  const solid = stationRigidBody(stationStructure(port.id, port.revision)!, {
      id: "station",
      x: 0,
      y: 0,
      heading: 0,
    }),
    ship = prefabById(prefabId)!,
    { mass, actuators, envelope } = compilePrefabFlight(ship, catalog),
    model = prefabEvaModel(ship, catalog) as EvaShipModel,
    profile = shipDockProfile(model, ship.sizeClass),
    fitted = fitBerth(port, berthId, profile);
  if (!fitted.ok) throw Error("does not fit");
  const run = dockRun(port, fitted.fit, model.radiusM, profile)!,
    frame = berthFrame(
      port,
      shipBerths(port).find(({ id }) => id === berthId)!,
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
      ? still === undefined
        ? { x: start[0], y: start[1], vx: 3, vy: -2, heading: 1, omega: 0 }
        : {
            ...{ x: start[0], y: start[1], vx: 0, vy: 0 },
            ...{ heading: still, omega: 0 },
          }
      : {
          ...{ x: pose.x + middleAt[0], y: pose.y + middleAt[1] },
          ...{ vx: 0, vy: 0, heading: pose.heading, omega: 0 },
        },
    impacts = 0,
    // How far beside its middle the ship came through the gate, in and out.
    gate = !!start && gateAhead(port, run, [...start]),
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
      [{ ...hull, ...at }, solid],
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
  ["a large ship to a side berth", "fed.l.bastion", "L1", BOTH],
  [
    "the ship with the weakest thrusters to a landing pad",
    "rj.l.maw",
    "P2",
    NONE,
  ],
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
    expect(out.seconds).toBeLessThan(120);
    expect(out.through.map(({ way }) => way)).toEqual(gates.out);
    for (const { besideM } of out.through) expect(besideM).toBeLessThan(1);
  },
  60_000,
);

test("a ship that overshot over its landing pad slides back to the mark, off the walls", () => {
  const ship = prefabById("fed.s.wren")!,
    profile = shipDockProfile(prefabEvaModel(ship, catalog)!, ship.sizeClass),
    fitted = fitBerth(TUMBE_PLAN, "P1", profile),
    { out, along } = berthFrame(
      TUMBE_PLAN,
      shipBerths(TUMBE_PLAN).find(({ id }) => id === "P1")!,
    );
  if (!fitted.ok) throw Error("does not fit");
  const { pose } = fitted.fit;
  for (const [side, beyond, turned] of [
    [11, 7, 0.25],
    [-11, 12, -0.4],
    [0, 14, 0],
    [0, 4.5, 0],
    [9, -9, 1.6],
  ] as const) {
    const way = fly(
      ship.id,
      "P1",
      [
        pose.x + along[0] * side - out[0] * beyond,
        pose.y + along[1] * side - out[1] * beyond,
      ],
      TUMBE_PLAN,
      pose.heading + turned,
    );
    expect(way.impacts, `${side} ${beyond}`).toBe(0);
    expect(way.seconds, `${side} ${beyond}`).toBeLessThan(40);
  }
}, 60_000);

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

test("automatic docking at T1 takes a medium ship through the gate once each way", () => {
  const ship = "ind.m.mule-plan";
  const trip = fly(ship, "T1", [-272, -44], NELCYNDA_PLAN);
  expect(trip.impacts).toBe(0);
  expect(trip.through.map(({ way }) => way)).toEqual(["in"]);
  expect(trip.seconds).toBeLessThan(300);
  const away = fly(ship, "T1", undefined, NELCYNDA_PLAN);
  expect(away.through.map(({ way }) => way)).toEqual(["out"]);
  expect(away.impacts).toBe(0);
}, 60_000);

test("Dock for me brings the Bastion to the outer pier and back clear of the rock", () => {
  for (const start of [[336, 82], undefined] as const) {
    const trip = fly("fed.l.bastion-plan", "T2", start, NELCYNDA_PLAN);
    expect(trip.impacts).toBe(0);
    expect(trip.seconds).toBeLessThan(300);
  }
}, 60_000);
