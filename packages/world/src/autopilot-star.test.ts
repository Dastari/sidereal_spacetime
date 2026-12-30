/** The autopilot and the radiation of a star, on the real module (#1716, #3169). */
import { expect, test } from "vitest";
import { newMapZone } from "@sidereal/content/zones";
import {
  newSystemMap,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import * as worldModule from "./index";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { publishZones } from "./zones";

const REACH = 1200;

type Point = { x: number; y: number };

function runAutopilot(
  ship: ReturnType<typeof pilotedShip>,
  from: Point & { heading?: number },
  goal: Point,
  {
    maxTicks = 6_000,
    onTick,
  }: { maxTicks?: number; onTick?: (tick: number) => void } = {},
) {
  const { db } = ship;
  ship.move({ heading: 0, ...from, vx: 0, vy: 0, omega: 0 });
  ship.stepWorldTicks(2);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      goalX: goal.x,
      goalY: goal.y,
      sequence: ship.next(),
    }),
  );
  const order = () => db.shipAutopilot.shipId.find(ship.shipId)!;
  const startOrder = { goalX: order().goalX, goalY: order().goalY };
  let traveled = 0,
    legs = 0,
    lastLeg: number | undefined,
    prev = ship.motion(),
    usedField = false;
  for (let i = 0; order().active && i < maxTicks; i++) {
    onTick?.(i);
    ship.stepWorldTicks(1);
    const cur = ship.motion();
    traveled += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    prev = cur;
    if (order().legX !== lastLeg) {
      if (order().legX !== undefined) legs++;
      lastLeg = order().legX;
    }
    if ((db.shipTransit.shipId.find(ship.shipId)?.speed ?? 0) > 500)
      usedField = true;
  }
  const end = ship.motion();
  return {
    reason: order().reason,
    active: order().active,
    traveled,
    legs,
    usedField,
    startGoal: startOrder,
    endGoal: { goalX: order().goalX, goalY: order().goalY },
    x: end.x,
    y: end.y,
  };
}

test("it flies round the radiation of a star, and never to a place inside", () => {
  const ship = pilotedShip("autopilot-star", FED_WREN_PLAN_PIN, 53),
    { db } = ship,
    { systemId } = ship.motion(),
    star = [...db.systemBody.by_system.filter(systemId)].find(
      ({ kind }) => kind === "star",
    )!,
    at = db.bodyWorldMotion.bodyId.find(star.id)!;
  ship.operator((ctx) =>
    ctx.db.systemBody.id.update({
      ...star,
      starJson: JSON.stringify({ radiationM: REACH }),
    }),
  );
  const fly = (goal: Point) => {
    let nearest = Infinity;
    const res = runAutopilot(ship, { x: at.x, y: at.y - 1700 }, goal, {
      onTick: () => {
        const { x, y } = ship.motion();
        nearest = Math.min(nearest, Math.hypot(x - at.x, y - at.y));
      },
    });
    return {
      nearest,
      reason: res.reason,
      x: res.x - at.x,
      y: res.y - at.y,
    };
  };
  const round = fly({ x: at.x, y: at.y + 1700 });
  expect(round.reason).toBe("Arrived");
  expect(round.nearest).toBeGreaterThan(REACH);
  expect(round.y).toBeCloseTo(1700, -2);

  const inside = fly({ x: at.x + 200, y: at.y });
  expect(inside.reason).toBe("Arrived");
  expect(inside.nearest).toBeGreaterThan(REACH);
}, 240_000);

test("inside star radiation it flies directly toward near, inside and far-side goals without detouring, while still avoiding solids (#3169)", () => {
  const ship = pilotedShip("autopilot-star-inside", FED_WREN_PLAN_PIN, 59),
    { db } = ship,
    { systemId } = ship.motion(),
    star = [...db.systemBody.by_system.filter(systemId)].find(
      ({ kind }) => kind === "star",
    )!,
    at = db.bodyWorldMotion.bodyId.find(star.id)!;
  ship.operator((ctx) =>
    ctx.db.systemBody.id.update({
      ...star,
      starJson: JSON.stringify({ radiationM: REACH }),
    }),
  );

  // 1. Inside -> far side (normal cruise): straight across, ~2300 m, zero detour legs.
  const farGoal = { x: at.x, y: at.y + 1700 };
  const far = runAutopilot(ship, { x: at.x, y: at.y - 600 }, farGoal);
  expect(far.reason).toBe("Arrived");
  expect(far.legs).toBe(0);
  expect(far.traveled).toBeLessThan(2450);
  expect(Math.hypot(far.x - farGoal.x, far.y - farGoal.y)).toBeLessThan(10);

  // 2. Inside -> another point inside the same star radiation: goal is NOT pushed out.
  const innerGoal = { x: at.x + 200, y: at.y + 200 };
  const inner = runAutopilot(ship, { x: at.x, y: at.y - 600 }, innerGoal);
  expect(inner.reason).toBe("Arrived");
  expect(inner.startGoal).toEqual({ goalX: innerGoal.x, goalY: innerGoal.y });
  expect(inner.legs).toBe(0);
  expect(inner.traveled).toBeLessThan(950);
  expect(Math.hypot(inner.x - innerGoal.x, inner.y - innerGoal.y)).toBeLessThan(
    10,
  );

  // 3. Inside -> leaving radially outward across edge: direct, zero detour legs or oscillation.
  const outGoal = { x: at.x, y: at.y + 1700 };
  const outward = runAutopilot(ship, { x: at.x, y: at.y + 600 }, outGoal);
  expect(outward.reason).toBe("Arrived");
  expect(outward.legs).toBe(0);
  expect(outward.traveled).toBeLessThan(1200);
  expect(Math.hypot(outward.x - outGoal.x, outward.y - outGoal.y)).toBeLessThan(
    10,
  );

  // 4. Inside -> near side (angled chord across edge): direct, zero detour legs.
  const nearGoal = { x: at.x + 900, y: at.y - 1100 };
  const nearStart = { x: at.x - 400, y: at.y - 800 };
  const nearStraight = Math.hypot(
    nearGoal.x - nearStart.x,
    nearGoal.y - nearStart.y,
  );
  const near = runAutopilot(ship, nearStart, nearGoal);
  expect(near.reason).toBe("Arrived");
  expect(near.legs).toBe(0);
  expect(near.traveled).toBeLessThan(nearStraight + 120);

  // 5. Inside -> far side via supercruise (>= 10 km): does not abort on Radiation of the star.
  const cruiseGoal = { x: at.x, y: at.y + 15_000 };
  const cruise = runAutopilot(ship, { x: at.x, y: at.y - 600 }, cruiseGoal);
  expect(cruise.reason).toBe("Arrived");
  expect(cruise.usedField).toBe(true);
  expect(cruise.legs).toBe(0);
  expect(cruise.traveled).toBeLessThan(15_900);
  expect(
    Math.hypot(cruise.x - cruiseGoal.x, cruise.y - cruiseGoal.y),
  ).toBeLessThan(10);

  // 5. Route replanning: entering star radiation clears an existing detour leg.
  ship.move({ x: at.x, y: at.y - 1700, heading: 0, vx: 0, vy: 0, omega: 0 });
  ship.stepWorldTicks(2);
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.startShipAutopilot(ctx, {
      goalX: at.x,
      goalY: at.y + 1700,
      sequence: ship.next(),
    }),
  );
  ship.stepWorldTicks(10);
  expect(db.shipAutopilot.shipId.find(ship.shipId)!.legX).toBeDefined();
  ship.move({ x: at.x, y: at.y - 600, heading: 0, vx: 0, vy: 0, omega: 0 });
  ship.stepWorldTicks(10);
  expect(db.shipAutopilot.shipId.find(ship.shipId)!.legX).toBeUndefined();
  ship.run(ship.pilot.auth, (ctx) =>
    worldModule.stopShipAutopilot(ctx, { sequence: ship.next() }),
  );

  // 6. Inside star radiation with a real solid rock directly ahead: still avoids the rock.
  const rock = [...db.systemBody.iter()].find((b) => b.kind === "asteroid")!;
  const rockPos = { x: at.x + 2, y: at.y + 100 };
  ship.operator(({ db: d }) => {
    const m = d.bodyWorldMotion.bodyId.find(rock.id)!;
    d.systemBody.id.update({ ...rock, radius: 24 });
    d.bodyWorldMotion.bodyId.update({
      ...m,
      ...rockPos,
      vx: 0,
      vy: 0,
      omega: 0,
      cellX: BigInt(Math.floor(rockPos.x / 400)),
      cellY: BigInt(Math.floor(rockPos.y / 400)),
    });
  });
  let rockClearance = Infinity;
  const pastRock = runAutopilot(
    ship,
    { x: at.x, y: at.y - 600 },
    { x: at.x, y: at.y + 1500 },
    {
      onTick: () => {
        const m = ship.motion();
        rockClearance = Math.min(
          rockClearance,
          Math.hypot(m.x - rockPos.x, m.y - rockPos.y) - 24,
        );
      },
    },
  );
  expect(pastRock.reason).toBe("Arrived");
  expect(rockClearance).toBeGreaterThan(10);
  expect(pastRock.traveled).toBeLessThan(2600);
}, 240_000);

test("harmless scenery (planets, fog) never causes detours, while harmful zones detour only from outside (#3169)", () => {
  const ship = pilotedShip("autopilot-scenery-zones", FED_WREN_PLAN_PIN, 67),
    { db } = ship,
    { systemId } = ship.motion();

  // 1. Fly straight across a planet (non-solid backdrop scenery).
  const planet = [...db.systemBody.by_system.filter(systemId)].find(
    ({ kind }) => kind === "planet",
  )!;
  const planetAt = db.bodyWorldMotion.bodyId.find(planet.id)!;
  let nearestPlanet = Infinity;
  const acrossPlanet = runAutopilot(
    ship,
    { x: planetAt.x, y: planetAt.y - 1200 },
    { x: planetAt.x, y: planetAt.y + 1200 },
    {
      onTick: () => {
        const m = ship.motion();
        nearestPlanet = Math.min(
          nearestPlanet,
          Math.hypot(m.x - planetAt.x, m.y - planetAt.y),
        );
      },
    },
  );
  expect(acrossPlanet.reason).toBe("Arrived");
  expect(acrossPlanet.legs).toBe(0);
  expect(nearestPlanet).toBeLessThan(25);
  expect(acrossPlanet.traveled).toBeLessThan(2500);

  // Destination right on top of planet XY is NOT shifted.
  const onPlanet = runAutopilot(
    ship,
    { x: planetAt.x, y: planetAt.y - 400 },
    { x: planetAt.x, y: planetAt.y },
  );
  expect(onPlanet.reason).toBe("Arrived");
  expect(onPlanet.startGoal).toEqual({ goalX: planetAt.x, goalY: planetAt.y });

  // 2. Publish two plasma storms, a harmless fog zone, and an elevated off-plane storm.
  const base = { x: 40_000, y: 40_000 };
  const stormA = {
    ...newMapZone("storm-a", base.x, base.y),
    name: "Storm A",
    shape: "ellipsoid" as const,
    height: 0,
    width: 1600,
    length: 1600,
    depth: 2000,
    ambience: { look: "plasma-storm" },
  };
  const stormB = {
    ...newMapZone("storm-b", base.x, base.y + 3000),
    name: "Storm B",
    shape: "ellipsoid" as const,
    height: 0,
    width: 1400,
    length: 1400,
    depth: 2000,
    ambience: { look: "plasma-storm" },
  };
  const greyFog = {
    ...newMapZone("fog-a", base.x + 12_000, base.y),
    name: "Grey fog",
    shape: "ellipsoid" as const,
    height: 0,
    width: 1600,
    length: 1600,
    depth: 2000,
    ambience: { look: "grey-fog" },
  };
  const offPlaneStorm = {
    ...newMapZone("storm-high", base.x + 24_000, base.y),
    name: "High storm",
    shape: "ellipsoid" as const,
    height: 3000,
    width: 1600,
    length: 1600,
    depth: 1000,
    ambience: { look: "plasma-storm" },
  };
  const overlapA = {
    ...newMapZone("overlap-a", base.x + 36_000, base.y),
    name: "Overlap A",
    shape: "ellipsoid" as const,
    height: 0,
    width: 1600,
    length: 1600,
    depth: 2000,
    ambience: { look: "plasma-storm" },
  };
  const overlapB = {
    ...newMapZone("overlap-b", base.x + 36_000, base.y + 900),
    name: "Overlap B",
    shape: "ellipsoid" as const,
    height: 0,
    width: 1600,
    length: 1600,
    depth: 2000,
    ambience: { look: "plasma-storm" },
  };
  ship.operator((ctx) => {
    const map = ctx.db.systemMapDefinition.id.find(systemId),
      doc: SystemMapDocument = map
        ? JSON.parse(map.documentJson)
        : newSystemMap(systemId, []);
    publishZones(
      ctx,
      {
        ...doc,
        zones: [stormA, stormB, greyFog, offPlaneStorm, overlapA, overlapB],
      },
      (map?.revision ?? 0n) + 1n,
    );
  });

  // Harmless grey fog: direct flight, zero detours.
  const throughFog = runAutopilot(
    ship,
    { x: greyFog.x, y: greyFog.y - 1200 },
    { x: greyFog.x, y: greyFog.y + 1200 },
  );
  expect(throughFog.reason).toBe("Arrived");
  expect(throughFog.legs).toBe(0);
  expect(throughFog.traveled).toBeLessThan(2500);

  // Elevated off-plane storm (cannot harm ships on plane): direct flight, zero detours.
  const underHighStorm = runAutopilot(
    ship,
    { x: offPlaneStorm.x, y: offPlaneStorm.y - 1200 },
    { x: offPlaneStorm.x, y: offPlaneStorm.y + 1200 },
  );
  expect(underHighStorm.reason).toBe("Arrived");
  expect(underHighStorm.legs).toBe(0);
  expect(underHighStorm.traveled).toBeLessThan(2500);

  // Outside Storm A -> far side of Storm A: detours around Storm A.
  let nearestA = Infinity;
  const roundA = runAutopilot(
    ship,
    { x: stormA.x, y: stormA.y - 1300 },
    { x: stormA.x, y: stormA.y + 1300 },
    {
      onTick: () => {
        const m = ship.motion();
        nearestA = Math.min(
          nearestA,
          Math.hypot(m.x - stormA.x, m.y - stormA.y),
        );
      },
    },
  );
  expect(roundA.reason).toBe("Arrived");
  expect(nearestA).toBeGreaterThan(790);

  // Inside Storm A -> far side of Storm A: direct route, zero detours.
  const outA = runAutopilot(
    ship,
    { x: stormA.x, y: stormA.y - 400 },
    { x: stormA.x, y: stormA.y + 1300 },
  );
  expect(outA.reason).toBe("Arrived");
  expect(outA.legs).toBe(0);
  expect(outA.traveled).toBeLessThan(1800);

  // Inside Storm A -> past Storm B: ignores Storm A, STILL detours around Storm B.
  let nearestB = Infinity;
  const throughAToPastB = runAutopilot(
    ship,
    { x: stormA.x, y: stormA.y - 400 },
    { x: stormB.x, y: stormB.y + 1300 },
    {
      onTick: () => {
        const m = ship.motion();
        nearestB = Math.min(
          nearestB,
          Math.hypot(m.x - stormB.x, m.y - stormB.y),
        );
      },
    },
  );
  expect(throughAToPastB.reason).toBe("Arrived");
  expect(nearestB).toBeGreaterThan(690);

  // Overlapping hazards (inside BOTH Overlap A and Overlap B -> outside both): direct, zero oscillation.
  const outBoth = runAutopilot(
    ship,
    { x: overlapA.x, y: overlapA.y + 450 },
    { x: overlapA.x, y: overlapB.y + 1300 },
  );
  expect(outBoth.reason).toBe("Arrived");
  expect(outBoth.legs).toBe(0);
  expect(outBoth.traveled).toBeLessThan(1850);

  // Overlapping hazards (inside Overlap A ONLY -> past overlapping Overlap B ahead):
  // does not back out of Overlap A, still routes around Overlap B without oscillating.
  let nearestOverlapB = Infinity;
  const acrossOverlap = runAutopilot(
    ship,
    { x: overlapA.x, y: overlapA.y - 400 },
    { x: overlapA.x, y: overlapB.y + 1300 },
    {
      onTick: () => {
        const m = ship.motion();
        nearestOverlapB = Math.min(
          nearestOverlapB,
          Math.hypot(m.x - overlapB.x, m.y - overlapB.y),
        );
      },
    },
  );
  expect(acrossOverlap.reason).toBe("Arrived");
  expect(nearestOverlapB).toBeGreaterThan(780);
}, 240_000);
