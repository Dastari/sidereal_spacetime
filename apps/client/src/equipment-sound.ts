import type { ScreenEffect } from "@sidereal/content/screen-effects";
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import type { gameAudio } from "./game-audio";

type Reading = {
  vision: boolean;
  air: number;
  out: boolean;
  interference: number;
};
const strength = (v: number) =>
  Math.round(Math.max(0, Math.min(1, v)) * 40) / 40;

/** Only the listener's requested picture, before personal display settings.
 * A missing body clears the previous reading without pretending to wake up. */
export function createEquipmentSounds(play: typeof gameAudio.play) {
  let last: Reading | undefined;
  let began = 0;
  function moment(
    effects: readonly ScreenEffect[] | undefined,
    receiver: boolean,
  ) {
    const before = last;
    if (!effects) {
      last = undefined;
      return !!before;
    }
    const read: Reading = {
      vision: false,
      air: 0,
      out: false,
      interference: 0,
    };
    for (const { name, strength: v } of effects) {
      if (name === "night-vision" && v > 0) read.vision = true;
      if (name === "low-air" && v >= 0.28)
        read.air = Math.max(read.air, strength(v));
      if (name === "blackout" && v > 0) read.out = true;
      if (name === "interference" && receiver)
        read.interference = Math.max(read.interference, strength(v));
    }
    if (read.out) read.air = read.interference = 0;
    if (read.air && !before?.air) began = performance.now() / 1000;
    last = read;
    if (!before) return true;
    if (read.out !== before.out)
      play(read.out ? "fade-out" : "come-round", read.out ? 0.35 : 0.31);
    else if (!read.out) {
      if (read.vision !== before.vision)
        play(read.vision ? "vision-on" : "vision-off", 0.39);
      if (read.interference >= 0.4 && before.interference < 0.4)
        play("static-burst", 0.32);
    }
    return (
      read.vision !== before.vision ||
      read.air !== before.air ||
      read.out !== before.out ||
      read.interference !== before.interference
    );
  }
  function add(
    loops: NonNullable<SoundState["loops"]>[number][],
    soon: SoundCue[],
    ready: boolean,
    receiver: boolean,
  ) {
    if (!last) return;
    if (ready || last.vision) soon.push("vision-on", "vision-off");
    if (receiver) soon.push("static-burst");
    const { air, out, interference, vision } = last;
    if (out || air) soon.push("come-round");
    if (out) return;
    const local = { distance: 0, pan: 0 };
    if (vision) loops.push({ ...local, kind: "vision-hum", level: 0.105 });
    if (air) {
      soon.push("fade-out");
      loops.push(
        {
          ...local,
          kind: "mask-breath",
          level: 0.06 + 0.244 * air,
          rate: 0.875 + 1.05 * air,
          sinceS: began,
        },
        {
          ...local,
          kind: "pulse",
          level: 0.075 + 0.22 * air,
          rate: 1 + 0.45 * air,
          sinceS: began,
        },
      );
    }
    if (interference)
      loops.push({
        ...local,
        kind: "static-bed",
        level: 0.25 * Math.sqrt(interference),
      });
  }
  return { moment, add };
}
