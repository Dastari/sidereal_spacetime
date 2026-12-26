import { expect, it, vi } from "vitest";
import { createPadSounds } from "./pad-sound";

const frame = (phase: string, elapsed: number) => ({
  shipId: "ship",
  stationId: "station",
  berthId: "pad",
  phase,
  pad: { approach: 6, elapsed },
});
it("follows the occupied pad clock, including a long wait with stairs folded", () => {
  const play = vi.fn(),
    stop = vi.fn(),
    tick = createPadSounds({ play, stop });
  const at = (phase: string, t: number) => tick(frame(phase, t));
  at("assigned", 0);
  at("clamping", 1);
  at("clamping", 3.7);
  at("clamping", 5);
  at("sinking", 0);
  at("sinking", 9.99);
  at("sinking", 10.1);
  at("docked", 0);
  at("docked", 4);
  at("releasing", 0);
  at("releasing", 0.23);
  at("releasing", 3);
  at("releasing", 180);
  at("rising", 0);
  at("rising", 3.5);
  at("departing", 0);
  at("returning", 0);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "struts-out",
    "pad-settle",
    "pad-down",
    "roof-close",
    "pad-lock",
    "stairs-out",
    "stairs-in",
    "roof-open",
    "pad-up",
    "struts-in",
  ]);
  expect(play.mock.calls[8][5].motion).toEqual({ elapsed: 0.5, duration: 10 });
  expect(play.mock.calls[6][5].motion.duration).toBe(2.5);
});
it("keeps an old snapshot silent and fades the running mechanism when the listener leaves", () => {
  const play = vi.fn(),
    stop = vi.fn(),
    tick = createPadSounds({ play, stop });
  tick(frame("sinking", 5));
  tick(frame("sinking", 6));
  expect(play).not.toHaveBeenCalled();
  tick(frame("sinking", 10.05));
  tick();
  tick(frame("rising", 4));
  tick(frame("returning", 0));
  expect(play.mock.calls.map(([cue]) => cue)).toEqual(["roof-close"]);
  expect(stop).toHaveBeenCalledWith("roof-close");
});

it("folds the stairs only after the doorway clears and re-arms on rewind", () => {
  const play = vi.fn(),
    stop = vi.fn(),
    tick = createPadSounds({ play, stop });
  tick(frame("docked", 4));
  for (const t of [0, 0.12, 0.03, 0.13]) tick(frame("releasing", t));
  expect(play).not.toHaveBeenCalled();
  tick(frame("releasing", 0.24));
  tick(frame("releasing", 0.02));
  expect(stop).toHaveBeenCalledWith("stairs-in");
  tick(frame("releasing", 0.25));
  expect(play).toHaveBeenCalledTimes(2);
  expect(play.mock.calls[1][5].motion.elapsed).toBe(0.25);
});
