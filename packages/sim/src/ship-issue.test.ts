import { expect, test } from "vitest";
import { partMaterials } from "@sidereal/content/ship-materials";
import { shipPart } from "@sidereal/content/ship-part-items";
import { settleShipIssue } from "./ship-issue";

const PART = "part.battery.sm";
const inPart = partMaterials("battery.sm", shipPart(PART)!.massKg);
const ship = { "alloy-sheet": 100, glass: 10 };
const issue = { issued: ship, kept: {} };

test("what a further free ship came with stays with it, and own material always comes back", () => {
  // 30 sheets and the owner's own seals come out.
  const first = settleShipIssue(issue, {
    built: { ...ship, "alloy-sheet": 70 },
    reserved: {},
    back: { "alloy-sheet": 30, "pressure-seal": 4 },
  });
  expect(first).toEqual({
    issued: ship,
    kept: { "alloy-sheet": 30 },
    back: { "pressure-seal": 4 },
  });
  // Set aside for a build and then given back: still not the owner's.
  expect(
    settleShipIssue(
      { ...first, kept: {} },
      {
        built: { ...ship, "alloy-sheet": 70 },
        reserved: {},
        back: { "alloy-sheet": 50 },
      },
    ),
  ).toMatchObject({ kept: { "alloy-sheet": 30 }, back: { "alloy-sheet": 20 } });
  // 25 sheets of their own go in: that many come free.
  expect(
    settleShipIssue(first, {
      built: { ...ship, "alloy-sheet": 95 },
      reserved: {},
      back: {},
    }),
  ).toMatchObject({ kept: { "alloy-sheet": 5 }, back: { "alloy-sheet": 25 } });
  // Shot off and gone: later changes do not have to make up for it.
  expect(
    settleShipIssue(issue, {
      built: { ...ship, "alloy-sheet": 70 },
      reserved: {},
      back: { "alloy-sheet": 3 },
    }),
  ).toMatchObject({
    issued: { ...ship, "alloy-sheet": 73 },
    kept: { "alloy-sheet": 3 },
    back: {},
  });
});

test("a finished part stays or comes back whole", () => {
  const out = settleShipIssue(
    { issued: inPart, kept: {} },
    { built: {}, reserved: {}, back: { [PART]: 2 } },
  );
  expect(out).toMatchObject({ kept: { [PART]: 1 }, back: { [PART]: 1 } });
  expect(
    settleShipIssue(out, { built: inPart, reserved: {}, back: {} }),
  ).toMatchObject({ kept: {}, back: { [PART]: 1 } });
});
