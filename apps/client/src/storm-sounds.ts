import type { AreaMoment } from "@sidereal/render";
import { strikePeaks } from "@sidereal/sim/ambience";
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

/** The picture and the sound share the same strike, including the time the
 * leader reaches each fork. Sound travel is an effect of the field (#1713). */
export function strikeParts(area: AreaMoment, ear: Listener): ThunderPart[] {
  const s = area.strike;
  if (!s || s.age >= 0.6 || s.brightness <= 0) return [];
  const metres = distance(s, area);
  const close = s.near && metres <= 180;
  const far = !s.near || metres >= 600;
  const gain = Math.min(1, s.brightness) * (ear.inside ? 0.58 : 1);
  const parts: ThunderPart[] = [];
  const angle = (p: Point) =>
    Math.atan2(p.x - area.x, p.y - area.y) + Math.PI / 2 - ear.alpha;
  // A deep one is far down in the cloud, whatever the picture has to do with it: its thunder comes late.
  const late = s.deep ? 3 + (s.seed % 100) / 33 : metres / 330;
  const at = late - s.age;
  const body = close ? 0.77 : far ? 0.395 : 0.57;
  function put(
    key: ThunderPart["key"],
    level: number,
    offset: number,
    hz: number,
    rate = 1,
    point: Point = s!,
    turn = 0,
    echo = false,
  ) {
    const delay = at + offset;
    if (delay < -0.12) return;
    parts.push({
      key,
      level: level * gain,
      delay: Math.max(0, delay),
      cutoff: ear.inside ? Math.min(hz, 268) : hz,
      rate,
      angle: angle(point) + turn * radians,
      elevation: Math.asin(point.height / Math.max(1, distance(point, area))),
      echo,
    });
  }
  if (close && !s.calm) {
    const [, second] = strikePeaks(s.seed);
    put("crack", 0.71, 0, 15000, 1, s.way[0]);
    put("crack", 0.42 * second.level, second.atS, 4700, 1.08, s.way[1]);
    for (const [i, [begin, end]] of s.branches.entries()) {
      const flash = i % 2 ? second : strikePeaks(s.seed)[0];
      const dt = i % 2 ? end.atS : begin.atS;
      put(
        "fork",
        0.19 * flash.level,
        flash.atS + dt,
        8800,
        1 + 0.04 * (i % 4),
        end,
      );
    }
  }
  if (!far)
    put(
      "rip",
      s.calm ? 0.19 : close ? 0.52 : 0.58,
      0.047,
      s.calm ? 415 : close ? 2520 : 1210,
    );
  put("roll", body, 0.085, far ? 172 : 370, 0.94);
  if (ear.inside) {
    if (close) put("rip", s.calm ? 0.26 : 0.64, 0.052, 112, 0.88);
    return parts;
  }
  const reflected = body * (ear.station ? 0.34 : 1);
  const side = Math.sin(angle(s)) > 0 ? -1 : 1;
  for (const [i, [t, turn, cutoff, rate, amount]] of (
    [
      [0.47, 122, 745, 0.9, 0.49],
      [1.26, -108, 414, 0.74, 0.36],
      [2.4, 162, 195, 0.61, 0.28],
    ] as const
  ).entries()) {
    put(
      far ? "roll" : "rip",
      reflected * amount,
      t,
      far ? cutoff * 0.35 : cutoff,
      rate,
      s,
      side * turn,
      true,
    );
    if (!far)
      put(
        "roll",
        reflected * (0.31 - 0.06 * i),
        t + 0.13,
        166 - i * 21,
        0.85,
        s,
        side * turn,
        true,
      );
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
