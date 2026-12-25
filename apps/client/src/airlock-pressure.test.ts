import { it, expect } from "vitest";
import { pressureWarnings } from "./airlock-readout";

it("matches accepted hatch and field states to visible rooms on the current ship", () => {
  const readings = [
    { shipId: "here", compartmentId: "lock", breathable: true },
    { shipId: "here", compartmentId: "lab", breathable: false },
    { shipId: "away", compartmentId: "cargo", breathable: false },
  ];
  const entries = [
    { id: "outer", room: "lock" },
    { id: "side", room: "lock" },
    { id: "hidden", room: "cargo" },
  ];
  const doors = new Map([
    ["outer", true],
    ["side", false],
    ["hidden", true],
  ]);
  const fields = new Set<string>();
  const state = { doors, fields };
  const unsafe = () => pressureWarnings("here", readings, entries, state);
  expect(unsafe()).toEqual(["lock", "lab"]);
  fields.add("outer");
  expect(unsafe()).toEqual(["lock", "lab"]);
  doors.set("side", true);
  expect(unsafe()).toEqual(["lock", "lab"]);
  doors.set("side", false);
  doors.set("outer", false);
  readings[0].breathable = false;
  expect(unsafe()).toEqual(["lock", "lab"]);
  readings[0].breathable = readings[1].breathable = true;
  expect(unsafe()).toEqual([]);
});
it("raises no alarm for the hatch that is open to a station, as long as the air there is good", () => {
  const readings = [
      { shipId: "here", compartmentId: "lock", breathable: true },
    ],
    entries = [
      { id: "collar", room: "lock" },
      { id: "side", room: "lock" },
    ],
    doors = new Map([["collar", true]]);
  const unsafe = (intoStation?: (id: string) => boolean) =>
    pressureWarnings("here", readings, entries, { doors, intoStation });
  const docked = (id: string) => id === "collar";
  expect(unsafe()).toEqual(["lock"]);
  expect(unsafe(docked)).toEqual([]);
  // Another hatch of the same room still leads into space.
  doors.set("side", true);
  expect(unsafe(docked)).toEqual(["lock"]);
  doors.set("side", false);
  readings[0]!.breathable = false;
  expect(unsafe(docked)).toEqual(["lock"]);
});
