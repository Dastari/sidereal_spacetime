import { expect, it } from "vitest";
import {
  createMedkitClock,
  crewWithMedkit,
  medkitInHand,
  type OwnMedkitRow,
} from "./medkit-use";

const S = 1_000_000n;
const row = (over: Partial<OwnMedkitRow> = {}): OwnMedkitRow => ({
  characterId: "me",
  itemId: "",
  startedMicros: 0n,
  finishMicros: 0n,
  readyMicros: 0n,
  sequence: 0n,
  endedMicros: 0n,
  outcome: "",
  healed: 0,
  ...over,
});
const using = row({
  itemId: "kit",
  startedMicros: 100n * S,
  finishMicros: 102n * S,
});
const healed = row({
  sequence: 1n,
  endedMicros: 102n * S,
  readyMicros: 122n * S,
  outcome: "healed",
  healed: 50,
});

it("times a use and its wait from arrival, whatever the device clock says", () => {
  let now = 5000;
  // The device clock is an hour wrong.
  const clock = createMedkitClock(
    () => now,
    () => 3700n * S,
  );
  expect(clock.read(undefined, "me")).toBeUndefined();
  expect(clock.read(using, "me")?.use).toEqual({
    itemId: "kit",
    startedAt: 5000,
    finishAt: 7000,
  });
  now = 6000;
  expect(clock.read(using, "me")?.use?.startedAt).toBe(5000);
  now = 7050;
  expect(clock.read(healed, "me")).toEqual({
    use: undefined,
    wait: { startedAt: 7050, readyAt: 27_050 },
    result: { at: 7050, outcome: "healed", healed: 50 },
  });
});

it("a stopped use starts no wait", () => {
  const clock = createMedkitClock(
    () => 0,
    () => 100n * S,
  );
  clock.read(undefined, "me");
  clock.read(using, "me");
  expect(
    clock.read(
      row({ sequence: 1n, endedMicros: 101n * S, outcome: "sprinted" }),
      "me",
    ),
  ).toEqual({
    use: undefined,
    wait: undefined,
    result: { at: 0, outcome: "sprinted", healed: 0 },
  });
});

it("rejoining shows the rest of the wait and no old result", () => {
  const clock = createMedkitClock(
    () => 0,
    () => 110n * S,
  );
  expect(clock.read(healed, "me")).toEqual({
    use: undefined,
    wait: { startedAt: -8000, readyAt: 12_000 },
    result: undefined,
  });
  // A dropped connection forgets local moments; the server row brings them back.
  expect(clock.read(healed, "me", false)).toBeUndefined();
  expect(clock.read(healed, "me")?.wait).toBeDefined();
  // Another character never inherits this one's wait.
  expect(clock.read(undefined, "other")).toBeUndefined();
  expect(clock.read(healed, "other")).toBeUndefined();
});

it("puts a medkit in the hand only while it is used, and changes nothing else", () => {
  const look = {
    crewAppearance: { weapon: "rifle", suit: "#123456" } as never,
    heldItem: "rifle-r001",
  };
  expect(medkitInHand(look, undefined)).toBe(look);
  expect(medkitInHand(look, "medkit")).toEqual({
    crewAppearance: { weapon: expect.any(String), suit: "#123456" },
    heldItem: "medkit",
  });
  const mate = {
    id: "mate",
    appearance: look.crewAppearance,
    heldItem: "rifle-r001",
  };
  expect(crewWithMedkit(mate, new Map([["me", "medkit"]]))).toBe(mate);
  // everyone sees the kind that is really in use
  for (const kind of ["medkit", "medkit-ampoule", "medkit-cuff"])
    expect(crewWithMedkit(mate, new Map([["mate", kind]])).heldItem).toBe(kind);
});
