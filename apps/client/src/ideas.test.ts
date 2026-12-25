import { expect, it } from "vitest";
import { ideaInSpace, type Surroundings } from "./ideas";

const at: Surroundings = {
  ship: { x: 0, y: 0 },
  stations: [{ planId: "keystone", name: "Keystone", x: 0, y: 3000 }],
  fields: [
    { name: "Far field", at: [9000, 0] },
    { name: "Near field", at: [1840, 0] },
  ],
  laser: true,
  jobs: [],
  nowMicros: 1000,
};
const patrol = (readyMicros: bigint) => [
  { jobId: "patrol-federation", readyMicros },
];

it("names a job never done, then the rocks, then a job again, and only what is there", () => {
  const first = ideaInSpace(at);
  expect(first).toMatch(/patrol.* on Keystone\.$/);
  const rocks = "You could cut ore in the Near field, 1.8 km away.";
  expect(ideaInSpace({ ...at, jobs: patrol(500n) })).toBe(rocks);
  // Without a laser the rocks are no idea, and a job counts only once its time has come.
  const bare = { ...at, laser: false };
  expect(ideaInSpace({ ...bare, jobs: patrol(500n) })).toBe(first);
  expect(ideaInSpace({ ...bare, jobs: patrol(2000n) })).toMatch(
    /^You could dock at Keystone, 3\.0 km away/,
  );
  expect(ideaInSpace({ ...at, stations: [], fields: [] })).toBeUndefined();
  expect(ideaInSpace({ ...at, ship: { x: 90_000, y: 0 } })).toBeUndefined();
});
