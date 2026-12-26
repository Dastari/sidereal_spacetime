import type { AreaMoment } from "@sidereal/render";
import type { SoundCue } from "@sidereal/render/game-sound";
import { expect, test, vi } from "vitest";
import { createFieldSounds } from "./field-sounds";
import type { HazardWarning } from "./star-radiation";

const place = { x: 0, y: 0, storm: 0 },
  strike = (inS: number, result = "") => ({
    ...{ seed: 4, own: true, caught: false, inS, result, tripS: 6 },
    ...{ x: 20, y: 0 },
  });
function sounds(has = true) {
  const play = vi.fn(),
    stop = vi.fn(),
    beds = vi.fn(),
    s = createFieldSounds(
      play,
      stop,
      beds,
      () => {},
      (name): name is SoundCue => has,
      () => 0.5,
    ),
    moment = (
      now: number,
      more: Partial<AreaMoment> = {},
      hazard?: Partial<HazardWarning>,
    ) =>
      s.moment(
        { ...place, fields: [], ...more } as AreaMoment,
        hazard as HazardWarning | undefined,
        now,
      );
  return {
    ...s,
    moment,
    stop,
    beds,
    cues: () => play.mock.calls.map((c) => c[0]),
  };
}

test("the leader is heard first, then what the server says it hit, and a part goes out and comes back", () => {
  const { moment, cues } = sounds();
  for (let t = 0; t < 1.5; t += 0.1) moment(t, { shipStrike: strike(1.5 - t) });
  expect(cues()).toEqual(["strike-leader"]);
  // The picture is there a moment before the answer of the server.
  moment(1.5, { shipStrike: strike(0) });
  expect(cues()).toHaveLength(1);
  moment(1.55, { shipStrike: strike(-0.05, "hull") });
  moment(1.6, { shipStrike: strike(-0.1, "hull") });
  expect(cues()).toEqual(["strike-leader", "strike-hull"]);
  moment(2.3);
  moment(5);
  expect(cues().slice(2)).toEqual(["trip-out"]);
  moment(7.7);
  moment(9);
  expect(cues().slice(3)).toEqual(["trip-back"]);
});
test("a shield that takes it keeps the power on, and a leader that leads nowhere stops", () => {
  const { moment, cues, stop } = sounds();
  moment(0, { shipStrike: strike(1.5) });
  moment(1.5, { shipStrike: strike(0, "shield") });
  for (let t = 2; t < 12; t++) moment(t);
  expect(cues()).toEqual(["strike-leader", "strike-shield"]);
  expect(stop).not.toHaveBeenCalled();
  moment(20, { shipStrike: { ...strike(1.5), seed: 5 } });
  moment(20.5);
  expect(stop).toHaveBeenCalledWith("strike-leader");
  moment(40, { shipStrike: { ...strike(0.1), seed: 6 } });
  moment(40.1, { shipStrike: { ...strike(0, "rock"), seed: 6 } });
  expect(cues().at(-1)).toBe("strike-rock");
});
test("a storm and its load on the shield glide in and out, with one warning near the end", () => {
  const { moment, cues, beds, clear } = sounds(),
    fields = [{ look: "plasma-storm", weight: 0.2 }],
    load = (stage: string, failsInS?: number, strain = 1.5) =>
      ({
        ...{ star: false, harm: true, inside: true, dose: 1, strain },
        notice: { stage, failsInS },
      }) as Partial<HazardWarning>;
  moment(0, { fields }, load("holds", Infinity, 0.6));
  expect(beds).toHaveBeenLastCalledWith({
    "plasma-surge": 0.22,
    "shield-simmer": 0.4,
  });
  moment(1, { fields }, load("fails", 40));
  expect(beds.mock.lastCall![0]).toHaveProperty("shield-strain");
  expect(cues()).toEqual([]);
  moment(2, { fields }, load("fails", 14));
  moment(3, { fields }, load("fails", 18));
  moment(3.5, { fields }, load("fails", 12));
  expect(cues()).toEqual(["shield-fray"]);
  moment(4);
  expect(beds).toHaveBeenLastCalledWith({});
  const calls = beds.mock.calls.length;
  moment(5);
  clear();
  expect(beds).toHaveBeenCalledTimes(calls);
});
test("names that the bank does not have are silent", () => {
  const { moment, cues, stop, clear } = sounds(false);
  moment(0, { shipStrike: strike(1.5) });
  moment(1.5, { shipStrike: strike(0, "hull") });
  moment(9);
  clear();
  expect(cues()).toEqual([]);
  expect(stop).not.toHaveBeenCalled();
});
