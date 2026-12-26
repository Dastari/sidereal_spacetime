import type { SceneState, StationMoment } from "@sidereal/render";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it, vi } from "vitest";
import { createStationSounds } from "./station-sounds";

const station = stationStructure("keystone", 3)!;
const alarm = { deck: 3, x: 134, y: 80, sinceMs: 1_766_000_000_000 };

it("calls once within reach, invalidates a pending call on departure and rearms for the next incident", () => {
  const play = vi.fn(),
    sounds = createStationSounds(play, () => 0.4);
  function hear(x: number, stationAlarm?: typeof alarm, level = "normal") {
    sounds.moment({
      station,
      deck: 3,
      x,
      y: 80,
      faults: [],
      linkId: "",
      live: { openRows: [], door: () => undefined, lift: () => undefined },
      now: BigInt(alarm.sinceMs + 3000) * 1000n,
    } as unknown as StationMoment);
    sounds.update({
      stationWays: {},
      localX: x,
      localY: 80,
      stationAlarm,
      stationState: { level },
    } as unknown as SceneState);
  }
  hear(80, alarm);
  expect(play).not.toHaveBeenCalled();
  hear(134, alarm);
  hear(134, { ...alarm });
  expect(play).toHaveBeenCalledTimes(1);
  expect(play).toHaveBeenCalledWith(
    "guide-alert",
    0.398,
    0.4,
    0,
    1,
    expect.anything(),
  );
  expect(play.mock.calls[0]![5].speechMetres).toBe(0);
  const current = play.mock.calls[0]![5].stillActive;
  expect(current()).toBe(true);
  hear(80, alarm);
  expect(current()).toBe(false);
  hear(134, alarm);
  hear(134);
  expect(play).toHaveBeenCalledTimes(1);
  expect(current()).toBe(false);
  hear(134, { ...alarm, sinceMs: alarm.sinceMs + 15_000 });
  expect(play).toHaveBeenCalledTimes(2);
  sounds.clear();
  expect(play.mock.calls[1]![5].stillActive()).toBe(false);
  // While everybody has to leave there is one call only, and the other is not made up for.
  const alerts = () => play.mock.calls.filter(([cue]) => cue === "guide-alert");
  hear(134, alarm, "evacuation");
  hear(134, alarm);
  expect(alerts()).toHaveLength(2);
});

it("calls everybody out every eight seconds until it is over, and says so once", () => {
  let time = 100;
  const play = vi.fn(),
    sounds = createStationSounds(
      play,
      () => 0,
      () => time,
    ),
    said = (level: string | undefined, seconds: number) => {
      play.mockClear();
      for (const end = time + seconds; time < end; time += 0.5)
        sounds.update({
          stationWays: {},
          stationState: level && { level },
        } as unknown as SceneState);
      return play.mock.calls.map(([cue]) => cue as string);
    };
  // Whoever comes aboard a quiet station hears nothing.
  expect(said(undefined, 5)).toEqual([]);
  expect(said("notice", 5)).toEqual(["guide-turn", "guide-notice"]);
  expect(said("evacuation", 20)).toEqual([
    "guide-turn",
    "guide-evacuate",
    "guide-evacuate",
    "guide-evacuate",
  ]);
  const last = play.mock.calls.at(-1)![5].stillActive;
  expect(last()).toBe(true);
  expect(said(undefined, 20)).toEqual(["guide-turn", "guide-clear"]);
  expect(last()).toBe(false);
  // Whoever arrives in the middle of it hears the call at once.
  sounds.clear();
  expect(said("evacuation", 1)).toEqual(["guide-evacuate"]);
});
