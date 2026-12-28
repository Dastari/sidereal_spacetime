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
  expect(first?.text).toMatch(/patrol.* on KEYSTONE\.$/);
  // The marker and the autopilot go to that person.
  expect(first?.leadsTo).toBe("person:keystone.orion-quartermaster");
  const rocks = "You could cut ore in the NEAR FIELD, 1.8 km away.";
  expect(ideaInSpace({ ...at, jobs: patrol(500n) })?.text).toBe(rocks);
  // Among the rocks it says what to do there, and leads nowhere.
  const loops: [number, number][][] = [
      [
        [-500, -500],
        [4000, -500],
        [4000, 500],
        [-500, 500],
      ],
    ],
    here = [{ ...at.fields[1]!, loops }];
  expect(ideaInSpace({ ...at, fields: here, jobs: patrol(500n) })).toEqual({
    text: "Look for ore: choose a rock of the NEAR FIELD, then mine it.",
  });
  // Without a laser the rocks are no idea, and a job counts only once its time has come.
  const bare = { ...at, laser: false };
  expect(ideaInSpace({ ...bare, jobs: patrol(500n) })).toEqual(first);
  expect(ideaInSpace({ ...bare, jobs: patrol(2000n) })?.text).toMatch(
    /^You could dock at KEYSTONE, 3\.0 km away/,
  );
  expect(ideaInSpace({ ...at, stations: [], fields: [] })).toBeUndefined();
  expect(ideaInSpace({ ...at, ship: { x: 90_000, y: 0 } })).toBeUndefined();
});

it("uses the current controls for a first flight when there is no nearby work", () => {
  const alone = {
    ...at,
    stations: [],
    laser: false,
    flight: { seated: false, key: "F" },
  };
  expect(ideaInSpace(alone)?.text).toMatch(/helm .*F/);
  expect(
    ideaInSpace({ ...alone, flight: { seated: true, key: "M" } })?.text,
  ).toMatch(/map .*M/);
  expect(ideaInSpace({ ...alone, stations: at.stations })?.text).toMatch(
    /patrol/,
  );
});
