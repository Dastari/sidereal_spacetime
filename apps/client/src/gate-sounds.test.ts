import { expect, it, vi } from "vitest";
import { gateLook } from "@sidereal/content/jump-gates";
import { jumpThrownAt } from "@sidereal/render/environment/jump-wave";
import { createGateSounds } from "./gate-sounds";
const aboardAt = (look: string) =>
  jumpThrownAt(gateLook(look)!.light.pullS, true);
const wave = {
  key: "launch",
  shipId: "ship",
  ship: { length: 10, width: 4 },
  kind: "leave" as const,
  own: true,
  drive: false,
  x: 0,
  y: 0,
  heading: 0,
  at: 0,
};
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
      sounds = createGateSounds(play, vi.fn(), vi.fn());
    sounds.moment(scene(look, "alignment", 2.5), listener);
    expect(sounds.update(listener).soon).toEqual([
      key,
      "jump-enter",
      "jump-exit",
      "jump-pull",
      "jump-front",
    ]);
    // The fixed recording may start partway through charging. Its last
    // sample must coincide with the picture's crossing for those aboard.
    const entry = aboardAt(look);
    const start = 4 + 1.5 + entry - duration;
    sounds.moment(scene(look, "charging", 4, start - 0.05), listener);
    expect(play).not.toHaveBeenCalled();
    sounds.moment(scene(look, "charging", 4, start + 0.15), listener);
    sounds.moment(scene(look, "opening", 1.5), listener);
    expect(play).toHaveBeenCalledTimes(1);
    expect(play.mock.calls[0][0]).toBe(key);
    expect(duration / play.mock.calls[0][4]).toBeCloseTo(duration - 0.15);
    sounds.moment(
      {
        ...scene(look, "transit", 3, entry + 0.01),
        waves: [wave],
      },
      listener,
    );
    expect(play.mock.calls.map((c) => c[0])).toEqual([key, "jump-enter"]);
  },
);
it("waits through an extended charge and releases the correct gate on interruption", () => {
  const play = vi.fn(),
    stop = vi.fn(),
    sounds = createGateSounds(play, stop, vi.fn());
  sounds.moment(scene("ring", "charging", 9, 2), listener);
  const start = 9 + 1.5 + aboardAt("ring") - 7.1;
  sounds.moment(scene("ring", "charging", 9, start - 0.1), listener);
  expect(play).not.toHaveBeenCalled();
  sounds.moment(scene("ring", "charging", 9, start + 0.04), listener);
  sounds.moment(scene("ring", "power_loss", 1), listener);
  expect(stop).toHaveBeenCalledExactlyOnceWith("gate-charge-ring");
});

it("does not replay a charge already in view on joining", () => {
  const play = vi.fn(),
    sounds = createGateSounds(play, vi.fn(), vi.fn());
  sounds.moment(scene("halves", "charging", 4, 0.1), listener);
  sounds.moment(scene("halves", "charging", 4, 0.2), listener);
  expect(play).not.toHaveBeenCalled();
});

it("fits a late lead-in and hands the drive strike over before the crossing, once for each frame", () => {
  const play = vi.fn(),
    stop = vi.fn(),
    callOff = vi.fn(),
    sounds = createGateSounds(play, stop, callOff);
  const frame = (phase: "build-up" | "travel" | "exit", at?: number) => {
    const leaving =
      phase === "build-up" ||
      (phase === "travel" && at !== undefined && at >= 0);
    sounds.moment(
      {
        gates: [],
        waves:
          at === undefined
            ? []
            : [
                {
                  ...wave,
                  drive: true,
                  at,
                  key: leaving ? "launch" : "exit",
                  kind: leaving ? "leave" : "arrive",
                },
              ],
        jump: {
          phase,
          elapsed: 0,
          length: 1.5,
          ship: { length: 10, width: 4 },
        },
      },
      listener,
    );
  };
  frame("build-up");
  frame("build-up", -1.45);
  expect(play.mock.calls[0][5].waveRemaining).toBeCloseTo(1.45);
  const strikes = () =>
    play.mock.calls.flatMap(([cue, , , delay, , from]) =>
      from.strike ? [[cue, from.strike, +delay.toFixed(3)]] : [],
    );
  // It waits for its moment from the first frame on, however slow the next one is.
  frame("build-up", -0.4);
  frame("build-up", -0.03);
  frame("travel", 0.01);
  frame("travel", 0.05);
  frame("travel", -0.61);
  // It holds until the server says that the ship is out.
  frame("travel", -0.61);
  // For a frame nobody knows where the ship is.
  frame("exit");
  frame("exit", -0.4);
  frame("exit", 0.4);
  expect(strikes()).toEqual([
    ["drive-enter", "launch", 1.45],
    ["drive-enter", "launch", 0.4],
    ["drive-enter", "launch", 0.03],
    ["drive-enter", "launch", 0],
    ["drive-exit", "exit", 0.61],
    ["drive-exit", "exit", 0.4],
  ]);
  expect(play.mock.calls.filter(([cue]) => cue === "jump-front")).toHaveLength(
    1,
  );
  expect(callOff).not.toHaveBeenCalled();
  frame("build-up");
  frame("build-up", -0.48);
  // The drive lost its power.
  frame("build-up");
  expect(callOff).toHaveBeenCalledExactlyOnceWith("drive-enter");
  sounds.clear();
  expect(stop).toHaveBeenCalledWith("jump-pull");
});

it("hears a disclosed remote wave just once through the hull and never from a free suit", () => {
  const play = vi.fn(),
    sounds = createGateSounds(play, vi.fn(), vi.fn());
  const moment = (at: number, who: Parameters<typeof sounds.moment>[1]) =>
    sounds.moment(
      {
        gates: [],
        waves: [
          {
            ...wave,
            kind: "arrive",
            key: "remote",
            shipId: "other",
            own: false,
            drive: true,
            x: 1,
            y: 1,
            at,
          },
        ],
      },
      who,
    );
  for (const who of [{ placeOf: () => undefined }, listener]) {
    sounds.moment({ gates: [], waves: [] }, who);
    for (const at of [-0.62, 0, 0.1]) moment(at, who);
  }
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "jump-front",
    "drive-exit",
    "drive-exit",
  ]);
  sounds.moment({ gates: [], waves: [] }, listener);
  moment(0.11, listener);
  expect(play).toHaveBeenCalledTimes(3);
  expect(play.mock.calls[1][1]).toBeLessThan(0.5);
  expect(play.mock.calls[1][5]).toMatchObject({
    ...{ who: "remote", muffle: 0.6, strike: "remote" },
  });
});
