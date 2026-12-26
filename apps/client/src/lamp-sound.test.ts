import { expect, it, vi } from "vitest";
import { createLampSound, type HeardLamp } from "./lamp-sound";
it("groups the front bank, ignores other ships and moves the motor only on a sustained lit sweep", () => {
  const play = vi.fn(),
    sound = createLampSound(play);
  const lamp = (
    id: string,
    lit: boolean,
    angle = 0,
    own = true,
  ): HeardLamp => ({
    id,
    lit,
    angle,
    ship: { own, id: own ? "here" : "there" },
    place: { spec: { kind: id === "s" ? "spot" : "front" } },
  });
  const at = (on: boolean, angle: number) =>
    sound.moment(
      [
        lamp("a", on),
        lamp("b", on),
        lamp("x", on, 0, false),
        lamp("s", true, angle),
      ],
      "here",
      0.05,
    );
  at(false, 3.14);
  at(true, -3.14);
  expect(sound.turning()).toBe(false);
  for (const d of [-3.06, -2.98, -2.9]) at(true, d);
  expect(sound.turning()).toBe(true);
  at(false, -2.9);
  at(false, -2.9);
  expect(sound.turning()).toBe(false);
  sound.moment([], undefined, 0.03);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "front-on",
    "front-off",
  ]);
});
