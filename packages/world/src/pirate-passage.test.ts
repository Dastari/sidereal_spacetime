import { expect, it } from "vitest";
import { NELCYNDA_PLAN as plan } from "@sidereal/content/station-plan";
import { berthRoute } from "@sidereal/sim/station-lanes";
import { stationToWorld } from "@sidereal/sim/station-docking";
import { inPassage } from "./pirate-passage";
it("follows both sets of pad lights in either direction without protecting the surrounding field", () => {
  const host = { x: 1254, y: -1680, heading: 1.39 };
  for (const id of ["P1", "P2"]) {
    const route = berthRoute(plan, id)!;
    for (const point of [...route.inbound, ...route.outbound]) {
      const [x, y] = stationToWorld(host, point);
      expect(inPassage(plan, host, { x, y })).toBe(true);
    }
    const [out] = route.inbound;
    const [wx, wy] = stationToWorld(host, [out![0] + 40, out![1] + 40]);
    expect(inPassage(plan, host, { x: wx, y: wy })).toBe(true);
  }
  expect(inPassage(plan, host, { ...host, y: host.y + 600 })).toBe(false);
});

import { vi } from "vitest";
vi.mock("./space-witness", () => ({
  shipIdentifies: vi.fn((_ctx, observer) => observer === "watching"),
}));
import { passageShot } from "./pirate-passage";
it("only the captain who saw the shot remembers the firing ship", () => {
  const [x, y] = berthRoute(plan, "P1")!.inbound[0]!;
  const observers = ["blind", "watching"].map((shipId) => ({
    shipId,
    laneShooters: [],
  }));
  const update = vi.fn((row) => Object.assign(observers[1]!, row));
  const ctx = {
    db: {
      pirateShip: {
        count: () => 2n,
        iter: () => observers,
        shipId: { find: () => undefined, update },
      },
      shipWorldMotion: {
        shipId: {
          find: (shipId: string) => ({ x, y, systemId: "system", shipId }),
        },
      },
      stationPlanHost: {
        stationId: {
          find: () => ({
            stationId: plan.id,
            planId: plan.id,
            planRevision: 1,
            stage: "public",
            systemId: "system",
            heading: 0,
            x: 0,
            y: 0,
          }),
        },
      },
    },
  } as never;
  passageShot(ctx, "firing");
  passageShot(ctx, "firing");
  expect(update).toHaveBeenCalledTimes(1);
  expect(observers.map((o) => o.laneShooters)).toEqual([[], ["firing"]]);
});
