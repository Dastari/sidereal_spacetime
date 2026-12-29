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
  expect(first?.text).toMatch(/patrol.* on KEYSTONE\.$/);
  // The marker and the autopilot go to that person.
  expect(first?.leadsTo).toBe("person:keystone.orion-quartermaster");
  const rocks = "You could cut ore in the NEAR FIELD, 1.8 km away.";
  expect(ideaInSpace({ ...at, jobs: patrol(500n) })?.text).toBe(rocks);
  // Without a laser the rocks are no idea, and a job counts only once its time has come.
  const bare = { ...at, laser: false };
  expect(ideaInSpace({ ...bare, jobs: patrol(500n) })).toEqual(first);
  expect(ideaInSpace({ ...bare, jobs: patrol(2000n) })?.text).toMatch(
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
    flight: () => ({ seated: true, key: "M" }),
  };
  expect(ideaInSpace(here)?.text).toMatch(/Point at a rock/);
  expect(
    ideaInSpace({ ...here, flight: () => ({ seated: false, key: "F" }) })?.text,
  ).toMatch(/helm .*F/);
  expect(ideaInSpace({ ...here, laser: false })?.text).toMatch(/map .*M/);
  expect(ideaInSpace({ ...here, zoneIds: ["system"] })?.text).toMatch(
    /1.8 km away/,
  );
});

it("uses the current controls for a first flight when there is no nearby work", () => {
  let seated = false;
  const alone = {
    ...at,
    stations: [],
    laser: false,
    flight: () => ({ seated, key: seated ? "N" : "F", mouse: true }),
  };
  const hint = ideaInSpace(alone);
  expect(hint?.text).toBe("Point at the helm and press F.");
  seated = true;
  expect(hint?.text).toBe("Choose a route on the map (N).");
  seated = false;
  expect(hint?.text).toMatch(/helm .*F/);
  expect(ideaInSpace({ ...alone, stations: at.stations })?.text).toMatch(
    /patrol/,
  );
});
