import type { SceneState, StationMoment } from "@sidereal/render";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it, vi } from "vitest";
import { createStationSounds } from "./station-sounds";

const station = stationStructure("keystone", 3)!;
const alarm = { deck: 3, x: 134, y: 80, sinceMs: 1_766_000_000_000 };

it("calls once within reach, invalidates a pending call on departure and rearms for the next incident", () => {
  const play = vi.fn(),
    sounds = createStationSounds(play, () => 0.4);
  function hear(x: number, stationAlarm?: typeof alarm) {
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
});
