import type { AreaMoment } from "@sidereal/render";
import { strikeFlickers, strikePeaks } from "@sidereal/sim/ambience";
import type { ThunderFrame, ThunderPart } from "@sidereal/render/game-sound";

type Listener = {
  alpha: number;
  inside: boolean;
  station: boolean;
  busy: boolean;
};
type Bolt = NonNullable<AreaMoment["strike"]>;
type Point = Pick<Bolt, "x" | "y" | "height">;
const radians = Math.PI / 180;
const distance = (p: Point, area: AreaMoment) =>
  Math.hypot(p.x - area.x, p.y - area.y, p.height);

const db = (value: number) => 10 ** (value / 20);

// Delay, level in dB, low-pass and angle from the discharge in Crack51.
// Each return scatters into a crack, a short fork and a second, duller arrival.
const reflections = [
  [0.357, -9, 6200, 24],
  [0.801, -11.4, 4750, -41],
  [1.432, -13.2, 3470, 85],
  [2.272, -15, 2600, -108],
  [3.329, -17.6, 2010, 137],
  [4.583, -19, 1570, -154],
  [6.042, -21.7, 1210, 107],
  [7.756, -23.5, 925, -65],
  [9.58, -26, 660, 147],
] as const;

/** The picture and the sound share the same strike, including the time the
 * leader reaches each fork. Sound travel is an effect of the field (#1713). */
export function strikeParts(area: AreaMoment, ear: Listener): ThunderPart[] {
  const s = area.strike;
  if (!s || s.age >= 0.6 || s.brightness <= 0) return [];
  const metres = distance(s, area);
  const far = s.deep || !s.near || metres >= 600;
  const close = !far && metres <= 180;
  const angle = (p: Point) =>
    Math.atan2(p.x - area.x, p.y - area.y) + Math.PI / 2 - ear.alpha;
  const bearing = angle(s);
  const side = Math.sin(bearing) > 0 ? -1 : 1;
  const at = (s.deep ? 3 + (s.seed % 100) / 33 : metres / 330) - s.age;
  const parts: ThunderPart[] = [];
  const strength = Math.min(1, s.brightness);
  function put(
    key: ThunderPart["key"],
    offset: number,
    level: number,
    cutoff: number,
    rate = 1,
    turn = 0,
    elevation = 14,
    echo = false,
    hull?: ThunderPart["hull"],
    attack?: number,
  ) {
    const delay = at + offset;
    if (delay < -0.12 && key !== "body" && key !== "swell") return;
    const gain = strength * (echo && ear.station ? 0.34 : 1);
    parts.push({
      key,
      delay,
      level: level * gain,
      cutoff,
      rate,
      angle: bearing + turn * radians,
      elevation: elevation * radians,
      echo,
      attack,
      hull: hull && { ...hull, level: hull.level * gain },
    });
  }

  if (!s.deep && !s.calm) {
    const [first, second] = strikePeaks(s.seed);
    const direct = close ? 1 : 0.32;
    const cap = close ? 15000 : 1680;
    put("crack", 0, 0.71 * direct, cap, 1, 0, 14, false, {
      level: 0.31 * direct,
      cutoff: 360,
    });
    put(
      "crack",
      second.atS,
      0.26 * direct,
      Math.min(cap, 4700),
      1.08,
      7,
      14,
      false,
      { level: 0.126 * direct, cutoff: 360 },
    );
    for (const [i, [begin, end]] of s.branches.entries()) {
      const flash = i % 2 ? second : first;
      const level = 0.19 * flash.level * direct;
      put(
        "fork",
        flash.atS + (i % 2 ? end.atS : begin.atS),
        level,
        Math.min(cap, 8800),
        1 + 0.04 * (i % 4),
        (angle(end) - bearing) / radians,
        14,
        false,
        { level: level * 0.46, cutoff: 360 },
      );
    }
    // Stable per strike. Turning the camera never rolls another set of echoes.
    let state = s.seed;
    const jitter = (span: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return (state / 2147483648 - 1) * span;
    };
    for (const [j, [offset, level, cut, turn]] of reflections.entries()) {
      const t = offset * (1 + jitter(0.035)) * (close ? 1 : 1.065);
      const width = 0.031 + 0.013 * j;
      const heading = turn * side + jitter(9);
      for (const [k, lag] of [0, width, width * 2.53].entries()) {
        const dt = t + lag * (0.97 + jitter(0.24));
        const spread = [0, 1, -1][k] * (13 + j * 8) * (1.025 + jitter(0.175));
        const rate = (1 - 0.023 * j - 0.033 * k) * (0.9955 + jitter(0.0295));
        const cutoff = cut * [1, 0.81, 0.61][k];
        const gain =
          0.71 * db(level - [0, 3.4, 6.7][k] + jitter(0.65) - (close ? 0 : 5));
        const air = close ? 1 : 0.47;
        put(
          k === 1 ? "fork" : "crack",
          dt,
          gain,
          cutoff * air,
          rate,
          heading + spread,
          -3 + jitter(15),
          true,
          {
            level: gain * db(-3),
            cutoff: Math.min(cutoff, 910 - j * 50) * air,
          },
          0.0009 + 0.00015 * j * j,
        );
      }
    }
  }
  if (!far) {
    const rip = s.calm ? 0.19 : close ? 0.46 : 0.32;
    put(
      "rip",
      0.047,
      rip,
      s.calm ? 415 : close ? 2520 : 1210,
      1,
      0,
      14,
      false,
      { level: rip * 0.674, cutoff: 360 },
    );
    const [a, b] = strikeFlickers(s.seed);
    put("body", 0.108, db(4) * 0.91, 480, 1, 0, -16, false, {
      level: db(4),
      cutoff: 177,
    });
    put("swell", a.atS, db(7) * 0.46, 391, 0.98, side * 112, -19, true, {
      level: db(7) * 0.46,
      cutoff: 360,
    });
    put("swell", b.atS, db(7) * 0.424, 263, 0.91, -side * 104, 9, true);
    put("swell", 5.32, db(10) * 0.269, 212, 0.81, side * 158, -26, true);
    put("swell", 6.8, db(10) * 0.174, 162, 1, side * 42, -18, true);
  } else {
    // A deep glow has only the pressure wave. A far bolt also has a filtered crack.
    put("body", 0, db(9) * 0.424, 161, 0.84, 0, -21);
    put("swell", 1.49, db(9) * 0.327, 268, 0.79, side * 112, -32, true);
    put("swell", 4.04, db(9) * 0.283, 205, 0.82, -side * 91, -14, true);
    put("swell", 7.43, db(9) * 0.226, 182, 0.72, side * 154, -38, true);
    put("swell", 10.41, db(9) * 0.172, 168, 0.76, side * 53, -12, true);
  }
  return parts;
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
