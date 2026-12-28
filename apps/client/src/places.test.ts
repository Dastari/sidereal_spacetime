import { GATE_LOOKS } from "@sidereal/content/jump-gates";
import { SERVICE_DEPOTS, STAR_SYSTEMS } from "@sidereal/content/star-systems";
import { freeStop } from "@sidereal/sim/autopilot";
import {
  gateParts,
  gateKeepOut,
  gateToWorld,
  gateWait,
} from "@sidereal/sim/jump-gate";
import { stationHullModel } from "@sidereal/sim/station-hull";
import {
  STATION_DOCKING,
  stationOutlineDistance,
  worldToStation,
} from "@sidereal/sim/station-docking";
import {
  stationStructure,
  pinnedStationPlan,
  registerStationPlanDocument,
  prepareStationPlan,
  forgetPublishedStationPlan,
} from "@sidereal/sim/station-structure";
import { expect, it } from "vitest";
import { createShipRoute } from "./autopilot";
import { courseTo, goalPlaces, middleOf, placeAt, placesOf } from "./places";

const gate = {
  gateId: "g",
  systemId: "home",
  name: "Gate",
  look: "halves",
  x: 9000,
  y: 0,
  heading: 1,
};
const keystone = {
  stationId: "k",
  systemId: "home",
  planId: "keystone",
  planRevision: 3,
  name: "Keystone",
  x: 24_800_000,
  y: 300,
  heading: 0.4,
};
const rows = {
  stations: [
    keystone,
    ...gateParts("g", GATE_LOOKS.halves!, gate).map((part) => ({
      ...keystone,
      ...part,
      name: "Gate",
    })),
  ],
  gates: [gate, { ...gate, gateId: "far", systemId: "other" }],
};

it("names each station and each jump gate of this system once, at any distance", () => {
  expect(placesOf(rows, "home").map(({ id, kind }) => [id, kind])).toEqual([
    ["k", "station"],
    ["g", "gate"],
  ]);
});

it("stops where a pilot may ask for a berth, well outside the station", () => {
  const { plan } = stationStructure("keystone", 3)!;
  for (const ship of [
    { x: 0, y: 0 },
    { x: 24_800_100, y: 9000 },
  ]) {
    const { x, y } = courseTo(rows, "k", ship)!,
      away = stationOutlineDistance(plan, worldToStation(keystone, [x, y]));
    expect(away).toBeGreaterThan(500);
    expect(away).toBeLessThan(STATION_DOCKING.requestRangeM);
    expect(courseTo(rows, "k", { x, y })).toBeUndefined();
  }
});

it("calls the goal beside a gate by the station the ship flies to, not by the gate", () => {
  // As in Acubens: the ship is in front of the ring, the outpost behind it.
  const ring = { ...gate, look: "ring", x: 0, y: 0, heading: Math.PI },
    outpost = {
      ...{ ...keystone, planId: "tumbe", name: "Outpost" },
      ...{ x: -900, y: -700, heading: 0 },
    },
    near = { stations: [outpost], gates: [ring] },
    ship = { x: 0, y: 197 },
    named = (goal: { x: number; y: number }) =>
      createShipRoute()(
        {
          ...{ active: true, stage: "Cruising", reason: "" },
          goalX: goal.x,
          goalY: goal.y,
        },
        { x: 0, y: 0 },
        goalPlaces(near, "home"),
        undefined,
        false,
      ).goal;
  expect(named(courseTo(near, "k", ship)!)).toBe("Outpost");
  expect(named(courseTo(near, "g", ship)!)).toBe("Gate");
  // The small station of a player, a kilometre from the big one: its own name at its lock.
  const small = { shipId: "o", systemId: "home", name: "Small", mine: true };
  Object.assign(near, { owned: [{ ...small, x: -900, y: 400 }] });
  expect(named({ x: -860, y: 420 })).toBe("Small");
  expect(named(courseTo(near, "k", ship)!)).toBe("Outpost");
});

// Issue 1590: from the front of the gate in Acubens the way to the outpost led away from it.
it("stops at each station near each kind of gate where the server lets the ship stop", () => {
  const wrong: string[] = [];
  let moved = 0;
  for (const look of ["halves", "ring"])
    for (const planId of ["tumbe", "keystone"])
      for (let turn = 0; turn < 24; turn++) {
        const a = (turn * Math.PI) / 12,
          near = { ...gate, look, x: 0, y: 0, heading: 1 },
          // As near to the gate as the placing tool allows.
          far = planId === "tumbe" ? 1140 : 1500,
          station = {
            ...{ ...keystone, stationId: "s", planId },
            ...{ x: Math.cos(a) * far, y: Math.sin(a) * far },
          },
          parts = gateParts("g", GATE_LOOKS[look]!, near).map((part) => ({
            ...keystone,
            ...part,
          })),
          built = stationStructure(planId, 3)!,
          solid = [
            { ...station, hullM: stationHullModel(built).radiusM },
            ...gateKeepOut(near, GATE_LOOKS[look]),
          ],
          out = (p: { x: number; y: number }) =>
            stationOutlineDistance(
              built.plan,
              worldToStation(station, [p.x, p.y]),
            );
        for (const ship of [
          gateWait(near, GATE_LOOKS[look]!),
          gateToWorld(near, [-14, -GATE_LOOKS[look]!.outM - 100]),
          gateToWorld(near, [300, 900]),
          { x: 40_000, y: -9_000 },
        ]) {
          const goal = courseTo(
            { stations: [station, ...parts], gates: [near] },
            "s",
            ship,
          );
          if (!goal) continue;
          // No ship reaches farther than 45 m from its middle.
          const server = freeStop(ship, goal, solid, 45);
          if (Math.hypot(goal.x, goal.y) < 400) moved++;
          if (
            server !== goal ||
            out(goal) > STATION_DOCKING.requestRangeM ||
            out(goal) > out(ship)
          )
            wrong.push(`${look} ${planId} ${turn}: ${out(ship)} ${out(goal)}`);
        }
      }
  expect(wrong).toEqual([]);
  expect(moved).toBeGreaterThan(0);
});

it("lets a ship stop inside the range of each depot, also of one at a gate", () => {
  for (const [systemId, depot] of Object.entries(SERVICE_DEPOTS)) {
    const at = STAR_SYSTEMS.find(({ id }) => id === systemId)?.gate,
      solid = Object.values(GATE_LOOKS).map((look) =>
        gateKeepOut(at ?? { x: 1e6, y: 1e6, heading: 0 }, look),
      );
    for (const one of solid) {
      const stop = freeStop({ x: 0, y: 9e6 }, depot, one, 45);
      expect(Math.hypot(stop.x - depot.x, stop.y - depot.y)).toBeLessThan(
        depot.radiusM,
      );
    }
  }
});

it("knows the station by the mark of a job, which stands in its middle", () => {
  const { x, y } = middleOf(keystone);
  expect(placeAt(rows, { x, y })).toBe("k");
  expect(placeAt(rows, { x: x + 90, y })).toBeUndefined();
});

it("locates a destination without consuming the station preparation work", () => {
  const ref = { ...keystone, planRevision: 517 };
  const base = pinnedStationPlan(keystone.planId, keystone.planRevision)!;
  const plan = { ...base.plan, revision: ref.planRevision };
  const key = plan.id + "@" + plan.revision;
  registerStationPlanDocument({ ...base, plan });
  try {
    expect(middleOf(ref)).toEqual(middleOf(keystone));
    expect(placesOf({ stations: [ref], gates: [] }, "home")[0]).toMatchObject({
      x: middleOf(ref).x,
      y: middleOf(ref).y,
    });
    // A synchronous compile would have filled the cache, skipping every step.
    expect(prepareStationPlan(ref).next().done).toBe(false);
  } finally {
    forgetPublishedStationPlan(key);
  }
  expect(middleOf(ref)).toEqual({ x: ref.x, y: ref.y, radius: 30 });
});
