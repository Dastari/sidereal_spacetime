import { expect, test } from "vitest";
import { OWN_STATION } from "@sidereal/content/own-station";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { collarCommand, collarRun } from "./collar-dock";
import { contactOutline } from "./collision";
import { prefabEvaModel, rotate, type EvaShipModel } from "./eva";
import { evaluateDockingAlignment } from "./eva-docking";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { compilePrefabFlight } from "./prefab-handling";
import { stepSystemSpace } from "./system-space";

const catalog = defaultPrefabComponentCatalog(),
  modelOf = (id: string) =>
    prefabEvaModel(prefabById(id)!, catalog) as EvaShipModel,
  station = modelOf(OWN_STATION.prefabId),
  outline = contactOutline(station)!,
  wall = {
    ...{ id: "station", x: outline.x, y: outline.y, vx: 0, vy: 0, omega: 0 },
    ...{ heading: 0, massKg: 1e12, inertia: 1e15, halfLength: 0, outline },
    radius: Math.hypot(outline.halfX, outline.halfY),
    ...{ lateralOffset: -outline.x, longitudinalOffset: -outline.y },
  };

/** Real thrusters, and the station as a wall: until the collars can close. */
function fly(id: string, lockId: string, [x, y]: readonly [number, number]) {
  const { mass, actuators, envelope } = compilePrefabFlight(
      prefabById(id)!,
      catalog,
    ),
    model = modelOf(id),
    lock = station.entries.find((e) => e.id === lockId)!,
    door = model.entries.find((e) => e.airlock)!,
    run = collarRun(station, lock, model, door),
    { pose } = run.fit,
    still = { systemId: "s", x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
  let at = { x, y, vx: 3, vy: -2, heading: 1, omega: 0 },
    impacts = 0;
  for (let tick = 0; tick < 400 * 20; tick++) {
    const middle = rotate([mass.centerX, mass.centerY], at.heading),
      motion = { ...at, x: at.x - middle[0], y: at.y - middle[1] };
    if (
      Math.hypot(motion.x - pose.x, motion.y - pose.y) < 1 &&
      evaluateDockingAlignment(
        ...([{ ...still, shipId: "station" }, lock] as const),
        ...([{ ...motion, shipId: "ship", systemId: "s" }, door] as const),
      ).ok
    )
      return { impacts, speed: Math.hypot(at.vx, at.vy) };
    const { vx, vy, heading } = collarCommand(run, motion, envelope);
    const step = stepSystemSpace(
      [
        {
          ...{ id: "ship", massKg: mass.massKg, inertia: mass.inertiaKgM2 },
          ...{ radius: model.radiusM, halfLength: 0, ...at },
          outline: contactOutline(model),
          ...{ authoredMidpointX: 0, authoredMidpointY: 0 },
          lateralOffset: -mass.centerX,
          longitudinalOffset: -mass.centerY,
        },
        wall,
      ],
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
    at = step.bodies.find((b) => b.id === "ship")!;
  }
  throw Error(`Not there: ${JSON.stringify(at)}`);
}

test.each([
  ["fed.s.wren", "dock-outer", [-300, 200]],
  ["fed.s.wren", "visitors-outer", [250, -180]],
  ["fed.l.kestrel-plan", "dock-outer", [90, 260]],
] as const)("%s comes to the lock %s without a bump", (id, lock, from) => {
  const { impacts, speed } = fly(id, lock, from);
  expect(impacts).toBe(0);
  expect(speed).toBeLessThan(1);
});
