import type { SceneState, StationMoment } from "@sidereal/render";
import { stationStructure } from "@sidereal/sim/station-structure";
import { expect, it, vi } from "vitest";
import { createStationSounds } from "./station-sounds";

const station = stationStructure("keystone", 1)!,
  NOW = 1_766_000_000_000;

it("sounds the horn of an alarm near and far in step, and says once that it is over", () => {
  let time = 100;
  const play = vi.fn(),
    sounds = createStationSounds(
      play,
      () => 0.4,
      () => time,
    );
  function hear(x: number, y: number, alarm = true) {
    sounds.moment({
      ...{ station, deck: 2, x, y, faults: [], linkId: "" },
      live: { openRows: [], door: () => undefined, lift: () => undefined },
      now: BigInt(NOW + (time - 100) * 1000) * 1000n,
    } as unknown as StationMoment);
    const { loops } = sounds.update({
      ...{ stationWays: {}, localX: x, localY: y },
      ...(alarm && {
        stationAlarm: { deck: 2, x: 137, y: 104, sinceMs: NOW - 3000 },
      }),
    } as unknown as SceneState);
    return Object.fromEntries((loops ?? []).map((l) => [l.kind, l]));
  }
  const at = hear(137.5, 106);
  expect(at["station-alarm-near"]).toMatchObject({ distance: 0, muffle: 0 });
  expect(at["station-alarm-far"]!.level).toBe(0);
  time += 2;
  const away = hear(80, 90);
  expect(away["station-alarm-far"]!.level).toBeGreaterThan(0.2);
  expect(away["station-alarm-near"]!.level).toBeCloseTo(0);
  // One clock for both, also two seconds later: three seconds before it was first heard.
  for (const loop of [...Object.values(at), ...Object.values(away)])
    expect(loop.sinceS).toBeCloseTo(97, 3);
  expect(play).not.toHaveBeenCalled();
  hear(137.5, 106, false);
  hear(137.5, 106, false);
  expect(play).toHaveBeenCalledTimes(1);
  expect(play.mock.calls[0]![0]).toBe("station-alarm-end");
});
