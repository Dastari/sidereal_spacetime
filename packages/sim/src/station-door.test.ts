import { describe, expect, it } from "vitest";
import {
  stationAirlockTurn,
  stationDoorClearance,
  stationDoorFraction,
  stationDoorTiming,
  stepStationDoor,
  type StationDoorSense,
  type StationDoorState,
} from "./station-door";

const nobody: StationDoorSense = {
  welcome: false,
  unwelcome: false,
  blocked: false,
};
const slide = stationDoorTiming("sliding", 2);
/** Runs a door for `ticks` world steps; counts what would be written. */
function run(
  door: StationDoorState | undefined,
  sense: StationDoorSense,
  ticks: number,
  start: bigint,
  timing = slide,
) {
  let writes = 0,
    now = start;
  for (let i = 0; i < ticks; i++) {
    now += 50_000n;
    const next = stepStationDoor(door, timing, sense, now);
    if (next !== door) writes++;
    door = next;
  }
  return { door, writes, now };
}

describe("automatic doors", () => {
  it("open, stay open for somebody, shut again and forget themselves", () => {
    const opened = run(undefined, { ...nobody, welcome: true }, 100, 0n);
    expect(opened.writes).toBe(1);
    expect(stationDoorFraction(opened.door, slide, opened.now)).toBe(1);
    const shut = run(opened.door, nobody, 100, opened.now);
    expect(shut.door).toBeUndefined();
    // gone, closing, gone for good
    expect(shut.writes).toBe(3);
  });
  it("turn round from where they are when a body gets between the leaves", () => {
    const open = run(undefined, { ...nobody, welcome: true }, 40, 0n);
    let { door, now } = run(open.door, nobody, 22, open.now);
    expect(door!.open).toBe(false);
    const before = stationDoorFraction(door, slide, now);
    expect(before).toBeGreaterThan(0);
    door = stepStationDoor(door, slide, { ...nobody, blocked: true }, now);
    expect(door!.open).toBe(true);
    expect(stationDoorFraction(door, slide, now)).toBeCloseTo(before, 9);
  });
  it("closing leaves count as further shut than they are drawn", () => {
    const door = { open: false, from: 1, since: 0n, clearedAt: 0n } as never;
    expect(stationDoorClearance(door, slide, 200_000n)).toBeLessThan(
      stationDoorFraction(door, slide, 200_000n),
    );
  });
  it("show a refusal while a stranger waits and nothing afterwards", () => {
    const refused = run(undefined, { ...nobody, unwelcome: true }, 50, 0n);
    expect(refused.writes).toBe(1);
    expect(refused.door).toMatchObject({ open: false, refused: true });
    expect(run(refused.door, nobody, 1, refused.now).door).toBeUndefined();
  });
  it("keep a lock when they shut", () => {
    const locked = { open: false, from: 0, since: 0n, clearedAt: 0n };
    const door = { ...locked, locked: true, refused: false };
    expect(run(door, nobody, 50, 0n)).toMatchObject({ door, writes: 0 });
  });
});

describe("blast doors", () => {
  const blast = stationDoorTiming("blast", 4);
  it("ignore people, answer the button, stay shut in a fight", () => {
    expect(
      run(undefined, { ...nobody, welcome: true }, 20, 0n, blast).door,
    ).toBeUndefined();
    const press = { ...nobody, pressed: true };
    const open = stepStationDoor(undefined, blast, press, 50_000n);
    expect(open?.open).toBe(true);
    const sealed = { ...press, sealed: true };
    expect(stepStationDoor(undefined, blast, sealed, 0n)).toMatchObject({
      open: false,
      refused: true,
    });
    // A fight shuts an open one, but not on a person.
    const later = 9_000_000n;
    expect(
      stepStationDoor(open, blast, { ...nobody, sealed: true }, later)!.open,
    ).toBe(false);
    expect(
      stepStationDoor(open, blast, { ...sealed, blocked: true }, later)!.open,
    ).toBe(true);
  });
});

it("an airlock moves one side at a time and shares it out", () => {
  const side = {
    open: 0,
    wanted: false,
    blocked: false,
    tired: false,
    since: 0n,
  };
  const wanted = { ...side, wanted: true };
  expect(stationAirlockTurn(side, side)).toBeUndefined();
  expect(stationAirlockTurn(wanted, side)).toBe("a");
  // B asks while A is not shut yet: neither opens until A has met.
  expect(stationAirlockTurn({ ...side, open: 0.1 }, wanted)).toBeUndefined();
  expect(stationAirlockTurn({ ...wanted, open: 1 }, wanted)).toBe("a");
  expect(
    stationAirlockTurn({ ...wanted, open: 1, tired: true }, wanted),
  ).toBeUndefined();
  expect(stationAirlockTurn({ ...wanted, since: 5n }, wanted)).toBe("b");
});

describe("without power", () => {
  const dead = { ...nobody, crank: true };
  it("notices nobody, but a crank moves it and it stays there", () => {
    const shut = run(undefined, { ...dead, welcome: true }, 100, 0n);
    expect(shut.door).toBeUndefined();
    const turned = run(undefined, { ...dead, pressed: true }, 1, 0n);
    expect(turned.door).toMatchObject({ open: true });
    const left = run(turned.door, dead, 4000, turned.now);
    expect(left.writes).toBe(0);
    expect(left.door!.open).toBe(true);
    const back = run(left.door, { ...dead, pressed: true }, 1, left.now);
    expect(back.door!.open).toBe(false);
    // With power it is an automatic door again.
    expect(run(left.door, nobody, 200, left.now).door).toBeUndefined();
  });
  it("never shuts on a body, and a fight holds a blast door as it is", () => {
    const blast = stationDoorTiming("blast", 4),
      fight = { ...dead, pressed: true, sealed: true };
    const turned = run(undefined, { ...dead, pressed: true }, 1, 0n, blast),
      open = run(turned.door, dead, 60, turned.now, blast);
    expect(open.door!.open).toBe(true);
    expect(
      stepStationDoor(
        open.door,
        blast,
        { ...dead, pressed: true, blocked: true },
        open.now,
      )!.open,
    ).toBe(true);
    expect(run(undefined, fight, 60, 0n, blast).door?.open ?? false).toBe(
      false,
    );
    expect(run(open.door, fight, 60, open.now, blast).door!.open).toBe(true);
  });
});
