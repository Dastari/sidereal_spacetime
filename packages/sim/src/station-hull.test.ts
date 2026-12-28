import { expect, it } from "vitest";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { stepContacts, type RigidBody } from "./collision";
import { segmentDistance } from "./cargo-carrier-collision";
import { evaSolidAt, type P2 } from "./eva";
import {
  rectOutlines,
  stationContactOutline,
  stationHullModel,
  stationRigidBody,
  stationWayOut,
} from "./station-hull";
import { stationStructure, wingToStation } from "./station-structure";

const keystone = stationStructure("keystone", 3)!;
const model = stationHullModel(keystone);
const solid = (x: number, y: number) => evaSolidAt(model, [x, y], new Set());

it("traces shapes with notches, holes and touching corners", () => {
  expect(rectOutlines([[0, 0, 4, 4]], [])).toEqual([
    {
      outer: [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ],
      holes: [],
    },
  ]);
  const ring = rectOutlines([[0, 0, 6, 6]], [[2, 2, 4, 4]]);
  expect(ring).toHaveLength(1);
  expect(ring[0]!.holes).toHaveLength(1);
  expect(rectOutlines([[0, 0, 6, 6]], [[2, 2, 4, 6]])[0]!.outer).toHaveLength(
    8,
  );
  const corners = rectOutlines(
    [
      [0, 0, 2, 2],
      [2, 2, 4, 4],
    ],
    [],
  );
  expect(corners.map(({ outer }) => outer.length)).toEqual([4, 4]);
});

it("is solid everywhere but in the bays", () => {
  for (const room of keystone.plan.rooms) {
    // The hangars and ways below the landing pads are in nobody's way.
    if (room.kind === "void" || room.deck < 0) continue;
    const [x0, y0, x1, y1] = room.rect,
      overBay = keystone.plan.rooms.some(
        (bay) =>
          bay.kind === "bay" &&
          (x0 + x1) / 2 > bay.rect[0] &&
          (x0 + x1) / 2 < bay.rect[2] &&
          (y0 + y1) / 2 > bay.rect[1] &&
          (y0 + y1) / 2 < bay.rect[3],
      );
    expect(solid((x0 + x1) / 2, (y0 + y1) / 2), room.id).toBe(!overBay);
  }
  // The side wall of a bay stands, its mouth does not.
  expect(solid(20, 17.2)).toBe(true);
  expect(solid(1.2, -3)).toBe(false);
  expect(solid(-1, 60)).toBe(false);
});

const ship = (over: Partial<RigidBody>): RigidBody => ({
  id: "ship",
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  heading: 0,
  omega: 0,
  massKg: 20_000,
  inertia: 200_000,
  radius: 3,
  halfLength: 0,
  ...over,
});
function fly(start: Partial<RigidBody>, station: RigidBody, seconds: number) {
  let body = ship(start),
    impacts = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    const step = stepContacts([body, station], 1 / 60);
    expect(step.exhausted).toBe(false);
    body = step.bodies.find(({ id }) => id === "ship")!;
    impacts += step.impacts;
  }
  return { body, impacts };
}

it("stops a ship at the hull, lets it into a bay, and turns with its pose", () => {
  const pose = { id: "station", x: 5000, y: -3000, heading: 0 },
    body = stationRigidBody(keystone, pose);
  // At the outer wall above the Wharf, from the north.
  const north = fly({ x: 5110, y: -2830, vy: -60 }, body, 2);
  expect(north.impacts).toBeGreaterThan(0);
  expect(north.body.y).toBeGreaterThan(-3000 + 138 + 2.9);
  // Through the mouth of the landing bay, along its middle.
  const bay = fly({ x: 4970, y: -3003, vx: 20 }, body, 3);
  expect(bay.impacts).toBe(0);
  expect(bay.body.x).toBeCloseTo(5030, 0);
  // Turned a quarter, the north side faces west.
  const turned = stationRigidBody(keystone, { ...pose, heading: Math.PI / 2 }),
    west = fly({ x: 4830, y: -2890, vx: 60 }, turned, 2);
  expect(west.impacts).toBeGreaterThan(0);
  expect(west.body.x).toBeLessThan(5000 - 138 - 2.9);
});

it("lets ships pass that it is not solid for", () => {
  const pose = { id: "station", x: 0, y: 0, heading: 0 };
  const start = { x: 110, y: 170, vy: -60 };
  expect(
    fly(start, stationRigidBody(keystone, pose, new Set()), 2).impacts,
  ).toBe(0);
  expect(
    fly(start, stationRigidBody(keystone, pose, new Set(["ship"])), 2).impacts,
  ).toBeGreaterThan(0);
});

it("is one body for the contact step for every station of the game, whatever way its wings lie", () => {
  const pose = { id: "station", x: 0, y: 0, heading: 0 };
  for (const plan of STATION_PLANS) {
    const { parts } = stationRigidBody(
      stationStructure(plan.id, plan.revision)!,
      pose,
    ).outline!;
    expect(parts.length, plan.id).toBeGreaterThan(plan.wings.length - 1);
    // Into each bay with an open side one can fly, and its far wall stops the ship.
    for (const berth of plan.berths.filter(({ kind }) => kind === "pad")) {
      const wing = plan.wings.find(({ id }) => id === berth.wing)!,
        to = ([x, y]: readonly [number, number], out: number) =>
          wingToStation(wing, [
            x + berth.normal[0] * out,
            y + berth.normal[1] * out,
          ]),
        [from, inside] = [to(berth.at, 40), to(berth.at, -20)],
        body = stationRigidBody(
          stationStructure(plan.id, plan.revision)!,
          pose,
        ),
        way = {
          x: from[0],
          y: from[1],
          vx: (inside[0] - from[0]) / 3,
          vy: (inside[1] - from[1]) / 3,
        };
      expect(fly(way, body, 3).impacts, berth.id).toBe(0);
      expect(fly(way, body, 6).impacts, berth.id).toBeGreaterThan(0);
    }
  }
});

it("leads a ship out from between the wings without touching a wall", () => {
  const SHIP_M = 12,
    { radiusM } = model,
    out = radiusM + 60,
    walls = stationContactOutline(keystone).parts.flatMap((part) =>
      part.map((a, i) => [a, part[(i + 1) % part.length]!] as const),
    ),
    space = (a: P2, b: P2) =>
      Math.min(...walls.map(([c, d]) => segmentDistance(a, b, c, d)));
  let led = 0;
  for (let x = -radiusM; x <= radiusM; x += 16)
    for (let y = -radiusM; y <= radiusM; y += 16)
      for (const goal of [
        [1300, -1300],
        [-1500, 200],
      ] satisfies P2[]) {
        const from: P2 = [x, y];
        if (solid(x, y) || space(from, from) < SHIP_M) continue;
        const way = stationWayOut(keystone, from, goal, SHIP_M, out);
        // Only a closed bay has no way out.
        if (!way) continue;
        led++;
        expect(space(from, goal)).toBeLessThan(SHIP_M + 3);
        expect(Math.hypot(...way)).toBeCloseTo(out);
        expect(space(from, way), `${x},${y}`).toBeGreaterThan(SHIP_M - 0.1);
      }
  expect(led).toBeGreaterThan(10);
});
