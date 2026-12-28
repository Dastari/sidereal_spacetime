/**
 * What space is like where a ship is: the ambience of the star system, changed by the areas it lies in.
 * `prepareAmbience` says it for a place, `createAmbienceGlide` carries the picture there softly. Pure and
 * presentation only; the rules of an area for ships are read by the server from the same map.
 */
import {
  AMBIENCE_LOOKS,
  CLEAR_AMBIENCE,
  fullAreaAmbience,
  type AmbienceFog,
  type AmbienceLight,
  type AmbienceMusic,
  type AmbienceRgb,
  type AmbienceStorm,
  type AreaAmbience,
} from "@sidereal/content/ambience";
import type { MapPoint } from "@sidereal/content/system-map";
import {
  AREA_SCREEN_EFFECTS,
  type AreaScreenEffect,
  type ScreenEffect,
} from "@sidereal/content/screen-effects";
import { spaceVista } from "@sidereal/content/environment";
import {
  prepareSpaceAreas,
  prepareSpaceBackground,
  type BackgroundWeight,
  type SpaceRegion,
} from "./space-background";

export { fullAreaAmbience };
type Writable<T> = {
  -readonly [K in keyof T]: T[K] extends AmbienceRgb
    ? [number, number, number]
    : T[K];
};
/** The blended value of one picture. Everything that paints or sounds reads this and nothing else. */
export interface Ambience {
  /** Pictures behind everything; the shares add up to 1. */
  backdrop: readonly BackgroundWeight[];
  fog: Readonly<AmbienceFog>;
  light: Readonly<AmbienceLight>;
  /** Flecks beside the ship, 0 to 1. */
  dust: number;
  storm: Readonly<PacedStorm>;
  /** Undefined: the usual music. */
  music?: AmbienceMusic;
  /** Only those that are there. */
  effects: readonly ScreenEffect[];
}
/** `pace`: strikes a minute as the area has them. `perMinute` glides, so at an edge it says only how much of the
 * storm is there: a pace that changes all the time would make other strikes in each picture. */
type PacedStorm = AmbienceStorm & { pace?: number };
interface Mixed {
  fog: Writable<AmbienceFog>;
  light: Writable<AmbienceLight>;
  storm: Writable<PacedStorm>;
  dust: number;
  /** One number for each of AREA_SCREEN_EFFECTS. */
  effects: number[];
}
const copyRgb = (c: AmbienceRgb): [number, number, number] => [...c];
const clear = (): Mixed => ({
  fog: {
    ...CLEAR_AMBIENCE.fog,
    color: copyRgb(CLEAR_AMBIENCE.fog.color),
    glow: copyRgb(CLEAR_AMBIENCE.fog.glow),
    threadColor: copyRgb(CLEAR_AMBIENCE.fog.threadColor!),
    fleck: copyRgb(CLEAR_AMBIENCE.fog.fleck!),
  },
  light: {
    ...CLEAR_AMBIENCE.light,
    ambientTint: copyRgb(CLEAR_AMBIENCE.light.ambientTint),
    rockTint: copyRgb(CLEAR_AMBIENCE.light.rockTint!),
  },
  storm: {
    ...CLEAR_AMBIENCE.storm,
    color: copyRgb(CLEAR_AMBIENCE.storm.color),
  },
  dust: 0,
  effects: AREA_SCREEN_EFFECTS.map(() => 0),
});

/** Moves `now` towards `to` by `share`, in place. `own` 0 to 1 is how much of `now` can be seen: a colour of
 * something that is not there yet is taken over at once. */
function towards<T extends object>(now: T, to: Partial<T>, share: number) {
  for (const key in to) {
    const a = now[key],
      b = to[key];
    if (typeof a === "number" && typeof b === "number")
      (now as Record<string, unknown>)[key] = a + (b - a) * share;
    else if (Array.isArray(a) && Array.isArray(b))
      for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * share;
  }
}
const without = <T extends object, K extends keyof T>(of: T, key: K) => {
  const { [key]: _, ...rest } = of;
  return rest;
};
/** `strength` tells whether anything is seen of it: only then do its other values have to glide. */
function towardsSeen<K extends string, T extends { [P in K]: number }>(
  now: T,
  to: Partial<T>,
  strength: K,
  share: number,
) {
  const was = now[strength],
    goal = to[strength] ?? was;
  now[strength] = (was + (goal - was) * share) as T[K];
  if (goal <= 0 && to[strength] !== undefined) return;
  const add = goal * share,
    sum = was * (1 - share) + add;
  towards(
    now,
    without(to as T, strength) as Partial<T>,
    sum > 0 ? add / sum : 1,
  );
}
/** Threads emit their own light. Unlike fog colour they must fade even as density goes to zero. */
function blendFog(now: Mixed["fog"], to: Partial<AmbienceFog>, share: number) {
  const { threads, ...fog } = to;
  towardsSeen(now, fog as never, "density", share);
  if (threads !== undefined || to.density === 0)
    now.threads = (now.threads ?? 0) * (1 - share) + (threads ?? 0) * share;
}
function mix(now: Mixed, a: AreaAmbience, share: number) {
  if (a.fog) blendFog(now.fog, a.fog, share);
  if (a.light) towards(now.light, a.light as never, share);
  if (a.storm) {
    const { pace = a.storm.perMinute, ...storm }: Partial<PacedStorm> = a.storm;
    towardsSeen(now.storm, storm as never, "perMinute", share);
    if (pace && share > 0) now.storm.pace = pace;
  }
  if (a.dust !== undefined) now.dust += (a.dust - now.dust) * share;
  if (a.effects)
    AREA_SCREEN_EFFECTS.forEach((name, i) => {
      now.effects[i] += ((a.effects![name] ?? 0) - now.effects[i]) * share;
    });
}
const effectsOf = (values: readonly number[]): ScreenEffect[] =>
  AREA_SCREEN_EFFECTS.flatMap((name: AreaScreenEffect, i) =>
    values[i]! > 0.004 ? [{ name, strength: Math.min(1, values[i]!) }] : [],
  );

/** Resolve the preset first. Keep authored values intact so editing the look never compounds the gain. */
function scaled(a: AreaAmbience): AreaAmbience {
  const factor = (a.intensityPct ?? 100) / 100;
  if (factor === 1) return a;
  const amplify = (v: number) => Math.min(1, v * factor);
  const fog = { ...a.fog },
    storm = { ...a.storm };
  if (fog.density !== undefined) {
    const density = fog.density * factor;
    fog.density = Math.min(1, density);
    // At full opacity, pull the bank closer instead of overflowing shader alpha.
    if (density > 1 && fog.reachM)
      fog.reachM = Math.max((fog.clearM ?? 0) + 1, fog.reachM / density);
  }
  if (fog.threads !== undefined) fog.threads = amplify(fog.threads);
  if (fog.glow)
    fog.glow = [
      amplify(fog.glow[0]),
      amplify(fog.glow[1]),
      amplify(fog.glow[2]),
    ];
  if (storm.perMinute !== undefined) storm.perMinute *= factor;
  if (storm.brightness !== undefined)
    storm.brightness = amplify(storm.brightness);
  return {
    ...a,
    fog: a.fog && fog,
    storm: a.storm && storm,
    dust: a.dust === undefined ? undefined : amplify(a.dust),
    effects:
      a.effects &&
      Object.fromEntries(
        Object.entries(a.effects).map(([k, v]) => [k, amplify(v)]),
      ),
  };
}

/** What an area says of itself, or what belongs to its sky when it says nothing more. */
const areaAmbience = (a: {
  ambience?: AreaAmbience;
  backgroundId?: string;
}): AreaAmbience | undefined =>
  a.ambience && Object.keys(a.ambience).some((k) => k !== "intensityPct")
    ? a.ambience
    : a.backgroundId
      ? AMBIENCE_LOOKS.find((l) => l.backgroundId === a.backgroundId)?.ambience
      : undefined;
/** Whether anything in a system can bring fog, lightning or a moving sky. */
export const hasAmbience = (region: SpaceRegion | undefined) =>
  !!region &&
  (!!region.ambience ||
    [...(region.zones ?? []).filter((z) => !z.root), ...region.fields].some(
      (a) => !!areaAmbience(a),
    ));

/** Every look is put together once. */
function wholeAmbience() {
  const full = new Map<AreaAmbience, AreaAmbience>();
  return (a: AreaAmbience, sky?: AreaAmbience) => {
    let whole = full.get(a);
    if (!whole)
      full.set(
        a,
        (whole = scaled(
          sky && sky !== a ? { ...sky, ...a } : fullAreaAmbience(a),
        )),
      );
    return whole;
  };
}
/** Only how thick the fog is at a place, as `prepareAmbience` says it, for a map of many places. */
export function prepareFogDensity(region: SpaceRegion | undefined) {
  const areasAt = prepareSpaceAreas(region),
    of = wholeAmbience(),
    all = region?.ambience && of(region.ambience).fog?.density;
  return (p: MapPoint): number => {
    const { system, areas } = areasAt(p);
    let density = (all ?? 0) * system;
    for (const { area, share } of areas) {
      if (area.ambience?.intensityPct === 0) continue;
      const a = areaAmbience(area),
        own = area.ambience ?? a,
        goal = own && of(own, a).fog?.density;
      if (goal !== undefined) density += (goal - density) * share;
    }
    return density;
  };
}
/** What a place in a system is like. Its cost is that of the areas round it. */
export function prepareAmbience(region: SpaceRegion | undefined) {
  const areasAt = prepareSpaceAreas(region),
    backdropAt = prepareSpaceBackground(region),
    of = wholeAmbience();
  return (p: MapPoint): Ambience => {
    const backdrop = backdropAt(p),
      now = clear(),
      { system, areas } = areasAt(p);
    now.dust = backdrop.reduce(
      (sum, w) => sum + spaceVista(w.id).dust * w.weight,
      0,
    );
    let music: AmbienceMusic | undefined;
    const add = (
      a: AreaAmbience | undefined,
      share: number,
      sky?: AreaAmbience,
    ) => {
      if (!a || share <= 0) return;
      const whole = of(a, sky);
      mix(now, whole, share);
      // Music cannot be half: it changes in the middle of the edge.
      if (whole.music && share >= 0.5) music = whole.music;
    };
    add(region?.ambience, system);
    for (const { area, share } of areas) {
      const a = areaAmbience(area);
      if (area.ambience?.intensityPct === 0) continue;
      add(area.ambience ?? a, share, a);
    }
    return {
      ...{ backdrop, fog: now.fog, light: now.light, storm: now.storm },
      ...{ dust: now.dust, music, effects: effectsOf(now.effects) },
    };
  };
}

/** Seconds of each of the two steps that soften a change. After about four times this it is done. */
const GLIDE_S = 0.8;
/** The music stays this long before it changes again, so a flight along an edge does not switch it. */
const MUSIC_REST_S = 6;
/**
 * Carries the picture to what a place is like. However fast the ship is, after a jump, on entering the game
 * inside an area and when somebody changes the area, it takes some seconds and never one step.
 */
export function createAmbienceGlide() {
  let first: Mixed | undefined,
    now: Mixed | undefined,
    music: AmbienceMusic | undefined,
    musicFor = Infinity;
  // Shares of the backdrops: the first step and the one that is seen.
  const shares = new Map<string, [number, number, number]>();
  const asMixed = (a: Ambience): Mixed => {
    const m = clear();
    mix(m, { fog: a.fog, light: a.light, storm: a.storm, dust: a.dust }, 1);
    AREA_SCREEN_EFFECTS.forEach((name, i) => {
      m.effects[i] = a.effects.find((e) => e.name === name)?.strength ?? 0;
    });
    return m;
  };
  const step = (from: Mixed, to: Mixed, share: number) => {
    blendFog(from.fog, to.fog, share);
    towards(from.light, to.light, share);
    const { pace, ...storm } = to.storm;
    towardsSeen(from.storm, storm, "perMinute", share);
    if (pace) from.storm.pace = pace;
    from.dust += (to.dust - from.dust) * share;
    towards(from.effects, to.effects, share);
  };
  return {
    /** `unseen`: nothing of space is in the picture now, so it may be there at once. */
    update(target: Ambience, dtS: number, unseen = false): Ambience {
      const to = asMixed(target);
      // On entering the game the backdrop is there with the first picture; fog and storm rise after it.
      const start = !now || !first;
      first ??= { ...clear(), dust: to.dust };
      now ??= { ...clear(), dust: to.dust };
      const share = unseen ? 1 : 1 - Math.exp(-Math.max(0, dtS) / GLIDE_S);
      step(first, to, share);
      step(now, first, share);
      const seen = new Set<string>();
      for (const { id, weight, gain = 1 } of target.backdrop) {
        seen.add(id);
        const s =
          shares.get(id) ?? (start ? [weight, weight, gain] : [0, 0, gain]);
        s[2] += (gain - s[2]) * share;
        s[0] += (weight - s[0]) * share;
        s[1] += (s[0] - s[1]) * share;
        shares.set(id, s as [number, number, number]);
      }
      let sum = 0;
      for (const [id, s] of shares) {
        if (!seen.has(id)) {
          s[0] -= s[0] * share;
          s[1] += (s[0] - s[1]) * share;
          if (s[1] < 0.002) {
            shares.delete(id);
            continue;
          }
        } else if (Math.abs(s[1] - s[0]) < 1e-4) s[1] = s[0];
        sum += s[1];
      }
      musicFor += Math.max(0, dtS);
      if (target.music !== music && musicFor >= MUSIC_REST_S) {
        music = target.music;
        musicFor = 0;
      }
      return {
        backdrop: [...shares].map(([id, s]) => ({
          id,
          weight: s[1] / sum,
          ...(s[2] !== 1 ? { gain: s[2] } : {}),
        })),
        ...{ fog: now.fog, light: now.light, storm: now.storm },
        ...{ dust: now.dust, music, effects: effectsOf(now.effects) },
      };
    },
  };
}

// ------------------------------------------------------------------ lightning

export interface AmbienceStrike {
  /** The same strike has the same number for everybody. */
  readonly n: number;
  /** Seconds since it began. */
  readonly age: number;
  /** In the fog beside the ship; else far away in the backdrop. */
  readonly near: boolean;
  /** Far below or behind the fog: no crack is seen, only a large glow that swells and sinks. */
  readonly deep: boolean;
  readonly seed: number;
  /** Seconds from its beginning until the last of its glow is gone. */
  readonly lastsS: number;
}
/** Base flash duration. Late returns can extend it, and the glow lingers. */
export const STRIKE_S = 0.9;
/** Of the time from one near strike to the next: how much a strike may come later than its turn. With 22 s
 * there are 14 to 30 s between two. */
const LATER = 4 / 11,
  /** More near strikes a minute would be a flicker. */
  MOST_A_MINUTE = 6;
/** Seconds in which the crack runs from its beginning to its end, and how much of it is there at once. */
const RUN_S = 0.07,
  RUN_FROM = 0.2;
export const STRIKE_RUN_S = RUN_S * (1 - RUN_FROM);
/** 0 to 1: how far along its way a strike of this age has come. */
export const strikeRun = (age: number) => Math.min(1, age / RUN_S + RUN_FROM);
/** One arm of a strike. The way of the strike itself goes from -1 to 1. */
export interface StrikeBranch {
  /** Where it leaves the way, and how far it goes on beside it. */
  readonly from: number;
  readonly length: number;
  /** Sideways for each step along the way; the sign is the side. */
  readonly slope: number;
  /** Seconds after the beginning of the strike at which it begins and has reached its end. */
  readonly atS: number;
  readonly endS: number;
}
const BRANCHES = 8;
/** The arms of a strike use the same geometry for every viewer. */
export function strikeBranches(seed: number): StrikeBranch[] {
  const reached = (at: number) =>
    Math.max(0, ((Math.min(1, at) + 1) / 2 - RUN_FROM) * RUN_S);
  return Array.from({ length: BRANCHES }, (_, k) => {
    const h = (salt: number) => hash(seed, 11 + k * 5 + salt),
      from = -0.86 + k * 0.21 + h(0) * 0.16,
      length = 0.22 + 0.5 * h(1),
      slope = (h(2) < 0.5 ? -1 : 1) * (0.35 + 1.05 * h(3));
    return {
      ...{ from, length, slope },
      ...{ atS: reached(from), endS: reached(from + length) },
    };
  });
}
/** The large turns of a strike, sideways at even steps along its way: between them it is a soft curve. Picture
 * and glow read the same, so that the glow lies where the crack was. */
const TURNS = 5,
  TURN_WIDE = 0.42;
export const strikeTurns = (seed: number) =>
  Array.from(
    { length: TURNS },
    (_, i) => (hash(seed, 71 + i) - 0.5) * TURN_WIDE,
  );
/** How far sideways a strike is at `along` of its way, -1 to 1. */
export function strikeBend(turns: readonly number[], along: number) {
  const at = ((Math.max(-1, Math.min(1, along)) + 1) / 2) * (turns.length - 1),
    i = Math.min(turns.length - 2, Math.floor(at)),
    f = at - i;
  return turns[i]! + (turns[i + 1]! - turns[i]!) * f * f * (3 - 2 * f);
}
/** The flashes of a strike: when each begins, how bright it is, and how fast it fades. */
const impactPeaks = (seed: number) =>
  [
    { atS: 0, level: 1, fallS: 0.07 },
    { atS: 0.14 + (seed % 97) / 900, level: 0.62, fallS: 0.16 },
  ] as const;
/** One clock for the light and the sound of an atmospheric discharge.
 * Values are [seconds from the first flash, strength]. In each group, any
 * four successive peaks span more than a second. */
const discharges = [
  [[0, 1]],
  [
    [0, 1],
    [0.37, 0.78],
  ],
  [
    [0, 0.55],
    [0.21, 0.74],
    [0.57, 1],
  ],
  [
    [0, 1],
    [0.39, 0.64],
    [1.24, 0.81],
    [1.56, 0.53],
  ],
  [
    [0, 0.44],
    [0.16, 0.55],
    [0.61, 1],
  ],
] as const;
export function strikePeaks(seed: number) {
  return discharges[Math.max(0, (seed % 10) - 5)].map(([atS, level]) => ({
    atS,
    level,
    fallS: 0.12,
  }));
}
const hash = (n: number, salt: number) => {
  let h = Math.imul(n ^ (salt * 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** The strike of this moment, if there is one. `clockS` is the time of day, equal for everybody. Strikes close
 * by come `perMinute` times, and half way between two of them there is one far away. Each group permits
 * at most three strong flashes per second. */
export function strikeAt(
  storm: Pick<AmbienceStorm, "perMinute">,
  clockS: number,
): AmbienceStrike | undefined {
  if (storm.perMinute <= 0) return undefined;
  const turnS = 60 / Math.min(MOST_A_MINUTE, storm.perMinute),
    k = Math.floor(clockS / turnS),
    closeAt = (k: number) => (k + LATER * hash(k, 2)) * turnS,
    begins = (n: number) =>
      n % 2 === 0
        ? closeAt(n / 2)
        : (closeAt((n - 1) / 2) + closeAt((n + 1) / 2)) / 2 +
          (hash(n, 4) - 0.5) * Math.min(2, turnS / 11);
  for (let n = 2 * k + 1; n >= 2 * k - 1; n--) {
    const age = clockS - begins(n);
    if (age < 0) continue;
    // The glow ends before the next strike. Sound may linger across several glows.
    const near = n % 2 === 0,
      deep = !near && hash(n, 3) < 0.6,
      lastsS = Math.min(
        (deep ? 15 : 10.8) + 1.2 * hash(n, 5),
        begins(n + 1) - begins(n) - 0.2,
      );
    if (age > lastsS) return undefined;
    return {
      ...{ n, age, near, deep, lastsS },
      seed: Math.floor(hash(n, 6) * 1e6),
    };
  }
  return undefined;
}
/** How bright a strike is, 0 to 1: the peaks share one discharge. With `calm` it only swells and fades, much
 * weaker, for players who want fewer flashes. A deep one always only swells and sinks. */
export function strikeLight(
  {
    age,
    seed,
    deep,
    lastsS,
    n,
  }: Pick<AmbienceStrike, "age" | "seed"> &
    Partial<Pick<AmbienceStrike, "deep" | "lastsS" | "n">>,
  calm = false,
) {
  if (deep) {
    if (age < 0 || !lastsS || age > lastsS) return 0;
    const up = Math.min(1, age / 0.6),
      out = Math.min(1, (lastsS - age) / 1.2);
    return (
      (calm ? 0.4 : 0.75) *
      up *
      up *
      (3 - 2 * up) *
      Math.exp(-Math.max(0, age - 0.6) / 4) *
      out
    );
  }
  if (age < 0 || age > 2) return 0;
  // Ship impacts use their own leader and short two-peak flash.
  const peaks = n === undefined ? impactPeaks(seed) : strikePeaks(seed);
  const duration = calm
    ? STRIKE_S
    : Math.max(STRIKE_S, peaks[peaks.length - 1].atS + 0.4);
  if (age > duration) return 0;
  const end = Math.min(1, (duration - age) / 0.2);
  if (calm) return 0.28 * Math.sin((Math.PI * age) / STRIKE_S) ** 2;
  const lit = peaks.map(({ atS, level, fallS }) =>
    age < atS
      ? 0
      : level *
        Math.min(1, (age - atS) / 0.025) *
        Math.exp(-(age - atS) / fallS),
  );
  return Math.min(1, Math.max(...lit)) * end;
}
/** Two faint flickers deep in the cloud after a strike: seconds after its beginning, how bright, and where along
 * its way (-1 to 1). They rise and fall softly. */
export const strikeFlickers = (seed: number) =>
  [
    { atS: 1.3 + 0.9 * hash(seed, 61), level: 0.34, along: hash(seed, 62) },
    { atS: 3.4 + 1.6 * hash(seed, 63), level: 0.22, along: -hash(seed, 64) },
  ] as const;
/** The glow that a strike leaves in the fog along its way: 0 to 1, it sinks until `lastsS`. And the flicker in
 * it, which `calm` leaves out. */
export function strikeGlow(
  { age, seed, lastsS }: Pick<AmbienceStrike, "age" | "seed" | "lastsS">,
  calm = false,
) {
  if (age < 0 || age >= lastsS) return { light: 0, flicker: 0, along: 0 };
  // Quick at first, then a long dim rest.
  const sinks = (1 - age / lastsS) ** 1.7,
    up = Math.min(1, age / 0.25);
  let flicker = 0,
    along = 0;
  if (!calm)
    for (const f of strikeFlickers(seed)) {
      const t = age - f.atS;
      if (t < 0) continue;
      const light =
        f.level *
        Math.min(1, t / 0.12) *
        Math.exp(-Math.max(0, t - 0.12) / 0.45) *
        Math.min(1, (lastsS - age) / 0.5);
      if (light > flicker) ((flicker = light), (along = f.along));
    }
  return {
    light: (calm ? 0.5 : 1) * up * sinks * (0.92 + 0.08 * Math.sin(age * 2.3)),
    ...{ flicker, along },
  };
}
