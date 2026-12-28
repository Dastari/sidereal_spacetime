import { expect, it } from "vitest";
import { ideaInSpace, type Surroundings } from "./ideas";

const at: Surroundings = {
  ship: { x: 0, y: 0 },
  stations: [{ planId: "keystone", name: "Keystone", x: 0, y: 3000 }],
  fields: [
    { id: "far", name: "Far field", at: [9000, 0] },
    { id: "near", name: "Near field", at: [1840, 0] },
  ],
  zoneIds: [],
  laser: true,
  jobs: [],
  nowMicros: 1000,
};
const patrol = (readyMicros: bigint) => [
  { jobId: "patrol-federation", readyMicros },
];

it("names a job never done, then the rocks, then a job again, and only what is there", () => {
  const first = ideaInSpace(at);
  expect(first).toMatch(/patrol.* on KEYSTONE\.$/);
  const rocks = "You could cut ore in the NEAR FIELD, 1.8 km away.";
  expect(ideaInSpace({ ...at, jobs: patrol(500n) })).toBe(rocks);
  // Without a laser the rocks are no idea, and a job counts only once its time has come.
  const bare = { ...at, laser: false };
  expect(ideaInSpace({ ...bare, jobs: patrol(500n) })).toBe(first);
  expect(ideaInSpace({ ...bare, jobs: patrol(2000n) })).toMatch(
    /^You could dock at KEYSTONE, 3\.0 km away/,
  );
  expect(ideaInSpace({ ...at, stations: [], fields: [] })).toBeUndefined();
  expect(ideaInSpace({ ...at, ship: { x: 90_000, y: 0 } })).toBeUndefined();
});

it("gives the next mining step inside a charted field instead of sending the pilot to its centre", () => {
  const here = {
    ...at,
    stations: [],
    zoneIds: ["system", "near"],
    flight: { seated: true, key: "M" },
  };
  expect(ideaInSpace(here)).toMatch(/Point at a rock/);
  expect(ideaInSpace({ ...here, flight: { seated: false, key: "F" } })).toMatch(
    /helm .*F/,
  );
  expect(ideaInSpace({ ...here, laser: false })).toMatch(/map .*M/);
  expect(ideaInSpace({ ...here, zoneIds: ["system"] })).toMatch(/1.8 km away/);
});

it("uses the current controls for a first flight when there is no nearby work", () => {
  const alone = {
    ...at,
    stations: [],
    laser: false,
    flight: { seated: false, key: "F" },
  };
  expect(ideaInSpace(alone)).toMatch(/helm .*F/);
  expect(ideaInSpace({ ...alone, flight: { seated: true, key: "M" } })).toMatch(
    /map .*M/,
  );
  expect(ideaInSpace({ ...alone, stations: at.stations })).toMatch(/patrol/);
});
