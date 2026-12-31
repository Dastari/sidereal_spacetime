import { it, expect } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { hostedStation } from "@sidereal/sim/station-structure";
import { roomResponse } from "../../../packages/render/src/room-echo";
import { acousticPlan, stationAcoustics } from "./room-acoustics";

it("only blends an open neighbour, equally at the sill, and loses it on exit", () => {
  const plan = acousticPlan();
  plan.add("near", 2, 3, 2.5, 0.7);
  plan.add("far", 20, 40, 10);
  plan.connect([
    {
      rooms: ["near", "far"],
      id: "door",
      door: true,
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 0,
    },
  ]);
  const at = (room: string | undefined, y: number, closed: number) =>
    plan.hear(room, 0.5, y, closed, (_, fraction) => fraction);
  expect(at("near", 0, 1).through).toBeUndefined();
  expect(at("near", 0, 0.5).open).toBe(0.25);
  expect(at("near", 0, 0)).toMatchObject({
    open: 0.5,
    through: { height: 10 },
  });
  expect(at("far", 0, 0)).toMatchObject({ open: 0.5, through: { soft: 0.7 } });
  expect(at("far", 6, 0).through).toBeUndefined();
  expect(at(undefined, 0, 0).room).toBeUndefined();
});

it("rings less in a hall full of things than in a bare one, and the same from its gallery", () => {
  const station = hostedStation({
      stationId: "x",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    })!,
    plan = stationAcoustics(station, []),
    ring = (id: string) =>
      roomResponse({ ...plan.hear(id, 0, 0, 0, () => 0).room! }),
    hall = ring("atrium");
  expect(hall.decay).toBeLessThan(1.6);
  expect(ring("pad-bay-P1").decay).toBeGreaterThan(1.5 * hall.decay);
  expect(ring("v-atrium")).toEqual(hall);
});
