import { expect, it, vi } from "vitest";
import { createGateSounds } from "./gate-sounds";
const listener = { shipId: "me", placeOf: () => ({ metres: 5, pan: 0 }) };
function scene(look: string, phase: string, length: number, elapsed = 0) {
  return {
    gates: [
      {
        id: "g",
        look,
        phase,
        length,
        elapsed,
        shipId: "ship",
        x: 0,
        y: 0,
        heading: 0,
        busy: false,
        arriving: 0,
        factionId: "",
      },
    ],
  };
}
it.each([
  ["ring", "gate-charge-ring", 7.1],
  ["halves", "gate-charge", 5.5],
] as const)(
  "ends the %s charge on entry even if the first frame is late",
  (look, key, duration) => {
    const play = vi.fn(),
      sounds = createGateSounds(play, vi.fn());
    sounds.moment(scene(look, "alignment", 2.5), listener);
    expect(sounds.update(listener).soon).toEqual([
      key,
      "jump-enter",
      "jump-exit",
    ]);
    sounds.moment(scene(look, "charging", 4, 0.15), listener);
    sounds.moment(scene(look, "opening", 1.5), listener);
    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0][0]).toBe(key);
    expect(duration / play.mock.calls[0][4]).toBeCloseTo(duration - 0.15);
    sounds.moment(
      scene(look, "transit", 3, look === "ring" ? 1.61 : 0.01),
      listener,
    );
    expect(play.mock.calls.map((c) => c[0])).toEqual([key, "jump-enter"]);
  },
);
it("waits through an extended charge and releases the correct gate on interruption", () => {
  const play = vi.fn(),
    stop = vi.fn(),
    sounds = createGateSounds(play, stop);
  sounds.moment(scene("ring", "charging", 9, 2), listener);
  sounds.moment(scene("ring", "charging", 9, 4.9), listener);
  expect(play).not.toHaveBeenCalled();
  sounds.moment(scene("ring", "charging", 9, 5.04), listener);
  sounds.moment(scene("ring", "power_loss", 1), listener);
  expect(stop).toHaveBeenCalledExactlyOnceWith("gate-charge-ring");
});

it("does not replay a charge already in view on joining", () => {
  const play = vi.fn(),
    sounds = createGateSounds(play, vi.fn());
  sounds.moment(scene("halves", "charging", 4, 0.1), listener);
  sounds.moment(scene("halves", "charging", 4, 0.2), listener);
  expect(play).not.toHaveBeenCalled();
});
