import type { AreaMoment } from "@sidereal/render";
import { strikePeaks } from "@sidereal/sim/ambience";
import type { ThunderFrame, ThunderPart } from "@sidereal/render/game-sound";

type Listener = {
  alpha: number;
  inside: boolean;
  station: boolean;
  busy: boolean;
};

/** Flash offsets are in simulation seconds, independent of sample pitch.
 * Deep and reduced-flash glows carry pressure only. */
export function strikeParts(area: AreaMoment, ear: Listener): ThunderPart[] {
  const s = area.strike;
  if (!s || s.age >= 0.6 || s.brightness <= 0) return [];
  const dx = s.x - area.x,
    dy = s.y - area.y;
  const metres = Math.hypot(dx, dy, s.height);
  const delay = (s.deep ? 3 + (s.seed % 100) / 33 : metres / 330) - s.age;
  const angle = Math.atan2(dx, dy) + Math.PI / 2 - ear.alpha;
  const strength = Math.min(1, s.brightness);
  if (s.deep || s.calm)
    return [{ key: "far", delay, angle, level: strength * 0.54, cutoff: 440 }];
  const peaks = strikePeaks(s.seed);
  const middle = !s.near || metres > 245;
  const cutoff = middle ? Math.max(1500, 3000 - metres) : 12000;
  const level = strength * (middle ? 0.48 : 0.75);
  return peaks.map(({ atS, level: power }, i) => ({
    key: i ? "return" : peaks.length === 1 ? "near" : "group",
    delay: delay + atS,
    angle,
    cutoff,
    level: level * power,
  }));
}

export function createStormSounds(send: (frame?: ThunderFrame) => void) {
  let last: number | undefined,
    active = false;
  function clear() {
    if (active) send();
    active = false;
    last = undefined;
  }
  return {
    clear,
    moment(area: AreaMoment, ear: Listener) {
      if (!(area.storm > 0)) return clear();
      active = true;
      const parts =
        area.strike && area.strike.n !== last ? strikeParts(area, ear) : [];
      if (area.strike) last = area.strike.n;
      send({
        parts,
        strength: area.storm,
        inside: ear.inside,
        busy: ear.busy,
        alpha: ear.alpha,
      });
    },
  };
}
