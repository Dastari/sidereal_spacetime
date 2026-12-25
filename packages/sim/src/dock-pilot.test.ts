import { expect, test } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PAD_PLAN as plan } from "@sidereal/content/station-plan";
import { contactOutline } from "./collision";
import {
  canDockItself,
  dockCommand,
  dockRun,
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
    fitted = fitBerth(plan, berthId, shipDockProfile(model, ship.sizeClass));
  if (!fitted.ok) throw Error("does not fit");
  const run = dockRun(plan, fitted.fit, model.radiusM)!,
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
    impacts = 0;
  for (let tick = 0; tick < 400 * 20; tick++) {
    const middle = rotate([mass.centerX, mass.centerY], at.heading),
      motion = { ...at, x: at.x - middle[0], y: at.y - middle[1] };
    const leaving = out && undockCommand(run, motion, envelope);
    if (leaving ? leaving.clear : !captureProblem(frame, run.fit, motion))
      return { impacts, seconds: tick / 20 };
    const { vx, vy, heading } = leaving || dockCommand(run, motion, envelope);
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

test.each([
  ["the small starter ship to a side berth", "fed.s.wren", "N2"],
  ["the small starter ship into a hangar", "fed.s.wren", "H2"],
  ["a large ship to a side berth", "fed.l.bastion", "L1"],
  ["the ship with the weakest thrusters into a hangar", "rj.l.maw", "H1"],
  ["the small starter ship to a landing pad", "fed.s.wren", "P1"],
  ["a large ship to a landing pad", "fed.l.bastion", "P2"],
])(
  "%s, from both sides and out again, without touching the station",
  (_, ship, berth) => {
    for (const [x, y] of [
      [900, 900],
      [-700, -300],
    ] as const)
      expect(fly(ship, berth, [x, y]).impacts).toBe(0);
    const out = fly(ship, berth);
    expect(out.impacts).toBe(0);
    expect(out.seconds).toBeLessThan(60);
  },
  60_000,
);

test("a ship without thrust to one side cannot dock by itself", () => {
  const { envelope } = compilePrefabFlight(PREFAB_SHIPS[0]!, catalog);
  expect(canDockItself(envelope)).toBe(true);
  expect(canDockItself({ ...envelope, left: 0 })).toBe(false);
});
