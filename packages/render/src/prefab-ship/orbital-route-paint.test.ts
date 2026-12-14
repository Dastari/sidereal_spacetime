import { it, expect } from "vitest";
import { SERVICE_PIPE_CHANNELS } from "@sidereal/sim/ship-draft-ops";
import { routePaint } from "./orbital-route-paint";
it("keeps installed jackets distinct within one batch and leaves the unassigned study alone", () => {
  const ranges = SERVICE_PIPE_CHANNELS.map((channel, i) => ({
    object: "service:0:" + channel + ":id:5,5",
    piece: "utility.elbow",
    material: "accent",
    role: "equipment",
    indexStart: i,
    indexCount: 1,
  }));
  const colours = routePaint(ranges, [4, 3, 0, 2, 1], 5)!;
  expect(colours[16]).toBeGreaterThan(colours[18]);
  expect(
    new Set(ranges.map((_, i) => colours.slice(i * 4, i * 4 + 3).join())),
  ).toHaveLength(5);
  expect(
    routePaint([{ ...ranges[0], material: "metal" }], [0], 1),
  ).toBeUndefined();
  expect(
    routePaint([{ ...ranges[0], object: "service:5,5" }], [0], 1),
  ).toBeUndefined();
});
