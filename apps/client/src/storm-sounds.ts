/** Thunder of an area with lightning (#1713): each strike is heard after its light, later and lower the
 * further away it is. Proposal, not owner-approved. */
import type { AreaMoment } from "@sidereal/render";

/** Metres a second. In space nothing would be heard at all; this is how far away it feels. */
const SOUND_MPS = 330;
/** Something that struck longer ago came into view; it did not strike now. */
const FRESH_S = 0.6;

export function createStormSounds(
  play: (cue: "thunder-near" | "thunder-far", level: number, x: number) => void,
) {
  let last = -1;
  let waiting: { at: number; near: boolean; level: number; x: number }[] = [];
  return {
    /** In each frame. `now` in seconds; `panOf` says where a point of the system is heard, -1 to 1. */
    moment(
      { strike, storm, x, y }: AreaMoment,
      now: number,
      panOf: (x: number, y: number) => number,
    ) {
      if (strike && strike.n !== last) {
        last = strike.n;
        if (strike.age < FRESH_S) {
          const metres = Math.hypot(strike.x - x, strike.y - y);
          waiting.push({
            at: now - strike.age + metres / SOUND_MPS,
            near: strike.near,
            // At the edge of the area the storm has only begun.
            level:
              storm *
              (strike.near ? 0.52 - Math.min(0.2, metres / 1400) : 0.38),
            x: panOf(strike.x, strike.y) * (strike.near ? 0.7 : 0.4),
          });
        }
      }
      if (!waiting.length) return;
      for (const w of waiting)
        if (w.at <= now)
          play(w.near ? "thunder-near" : "thunder-far", w.level, w.x);
      waiting = waiting.filter((w) => w.at > now);
    },
    clear() {
      waiting = [];
    },
  };
}
