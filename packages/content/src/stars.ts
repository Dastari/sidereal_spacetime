/**
 * The kinds of stars a system can have, and what a star of its own is like (#1716). Kind and size belong
 * to every body (`appearance`, `radius`); temperature, age and colour are the star's own and may be left
 * out, then it is like most of its kind. So may the radiation round it, the one thing here that harms.
 */
export type StarSort = "sun" | "black-hole" | "neutron" | "pulsar";
export interface StarTraits {
  intensityPct?: number;
  /** Soft rim as a percentage of the radiation radius. */
  rimPct?: number;
  /** Of its surface, kelvin. It decides the colour. */
  temperatureK?: number;
  /** Thousand million years. A young star has more spots and fire. */
  ageGyr?: number;
  /** `#rrggbb`, instead of the colour of its temperature. */
  colour?: string;
  /** How far its radiation reaches, metres; 0: it has none. */
  radiationM?: number;
  /** What it takes from the shields of a ship right over it, points a second. */
  radiationPerS?: number;
}
export interface StarKind {
  id: string;
  label: string;
  sort: StarSort;
  temperatureK: number;
  ageGyr: number;
  /** How old it gets, thousand million years. */
  lifeGyr: number;
  /** Spots and fire of a young one, 0 to 1. */
  wild: number;
  /** For a new one on the map. */
  radiusM: number;
  /** What tells it from the others beside its colour; 1 is a yellow star. */
  own: StarCharacter;
}
export interface StarCharacter {
  /** How small the cells of its surface are. */
  cells: number;
  spots: number;
  /** How high the sea of fire round it stands. */
  fire: number;
  /** The long soft rays. */
  rays: number;
  /** How high the arcs and the few great flares stand. */
  flares: number;
  /** A soft edge and a thin veil far outside: 0 or 1. */
  veil: number;
  /** How quickly everything on it moves. */
  pace: number;
}
const kind = (
  id: string,
  label: string,
  sort: StarSort,
  [temperatureK, ageGyr, lifeGyr, wild, radiusM]: [
    number,
    number,
    number,
    number,
    number,
  ],
  [cells, spots, fire, rays, flares, veil, pace] = [1.3, 1, 0.85, 1, 1, 0, 1],
): StarKind => ({
  ...{ id, label, sort, temperatureK, ageGyr, lifeGyr, wild, radiusM },
  own: { cells, spots, fire, rays, flares, veil, pace },
});
export const STAR_KINDS: readonly StarKind[] = [
  kind(
    "star-blue-giant-r001",
    "Blue giant",
    "sun",
    [22000, 0.01, 0.05, 0.7, 110],
    [1.8, 0.4, 0.8, 2.2, 0.8, 0, 1.5],
  ),
  kind(
    "star-white-r001",
    "White star",
    "sun",
    [8600, 0.4, 2, 0.5, 80],
    [1.3, 0.45, 0.6, 1.4, 0.7, 0, 0.8],
  ),
  kind("star-yellow-r001", "Yellow star", "sun", [5700, 4.6, 10, 1, 72]),
  kind(
    "star-orange-r001",
    "Orange star",
    "sun",
    [4500, 7, 25, 0.9, 64],
    [0.8, 1.3, 1, 0.8, 1, 0, 0.8],
  ),
  kind(
    "star-red-dwarf-r001",
    "Red dwarf",
    "sun",
    [3000, 5, 100, 1, 36],
    [0.7, 2, 0.42, 0.3, 1.9, 0, 0.9],
  ),
  kind(
    "star-red-giant-r001",
    "Red giant",
    "sun",
    [3500, 11, 12, 4, 130],
    [0.42, 1.7, 0.75, 0.6, 0.6, 1, 0.4],
  ),
  kind("black-hole-r001", "Black hole", "black-hole", [4300, 8, 100, 0.5, 40]),
  kind("neutron-star-r001", "Neutron star", "neutron", [30000, 1, 14, 0.5, 9]),
  kind("pulsar-r001", "Pulsar", "pulsar", [30000, 0.02, 14, 1, 9]),
];
/** The first sun of the game. It is a yellow star like the others now. */
export const FIRST_STAR = "yellow-main-sequence-r013";
/** A star is heard from here on, louder the nearer. */
export const STAR_HEARD_M = 12_000;
export const STAR_LIMITS = {
  intensityPct: { min: 0, max: 300 },
  rimPct: { min: 0, max: 100 },
  temperatureK: { min: 2000, max: 1_000_000 },
  ageGyr: { min: 0, max: 14 },
  // No ship may jump to within 20 km of a star, so nobody arrives inside.
  radiationM: { min: 0, max: 15_000 },
  radiationPerS: { min: 0, max: 500 },
} as const;
export const starKind = (appearance: string | undefined) =>
  STAR_KINDS.find(
    ({ id }) =>
      id === (appearance === FIRST_STAR ? "star-yellow-r001" : appearance),
  );

/** Reach in metres and points a second, for a star that has no figures of its own. Hot ones are the worst. */
const RADIATION: Readonly<Record<string, readonly [number, number]>> = {
  "star-blue-giant-r001": [9000, 120],
  "star-white-r001": [8000, 90],
  "star-yellow-r001": [6000, 60],
  "star-orange-r001": [5000, 40],
  "star-red-dwarf-r001": [3000, 15],
  "star-red-giant-r001": [6000, 20],
  "black-hole-r001": [7000, 60],
  "neutron-star-r001": [7000, 100],
  "pulsar-r001": [8000, 110],
};
/** The radiation round a star; undefined when it has none. */
export function starRadiation(
  appearance: string | undefined,
  traits: StarTraits = {},
) {
  const own = starKind(appearance),
    [reach, strength] = (own && RADIATION[own.id]) ?? [0, 0],
    reachM = traits.radiationM ?? reach,
    perS = traits.radiationPerS ?? strength;
  const intensity = (traits.intensityPct ?? 100) / 100;
  return own && reachM > 0 && perS > 0 && intensity > 0
    ? { reachM, perS, intensity, rim: (traits.rimPct ?? 5) / 100 }
    : undefined;
}

export type Rgb = readonly [number, number, number];
export interface StarLook {
  sort: StarSort;
  /** Cool places, the body, the hottest places, the fire round it. As shown on the screen. */
  deep: Rgb;
  body: Rgb;
  core: Rgb;
  corona: Rgb;
  /** What it throws on planets, ships and rocks. */
  light: Rgb;
  /** Spots and fire, 0 to 1. */
  wild: number;
  own: StarCharacter;
}
type Step = [number, ...Rgb[]];
/** Kelvin; deep, body, core, corona, light. Strong colours on purpose: a real star is nearly white. */
const COLOURS: readonly Step[] = [
  [
    ...([2600, [0.07, 0.0, 0.004], [0.5, 0.03, 0.008]] as const),
    ...([
      [1, 0.4, 0.1],
      [1, 0.17, 0.03],
      [1, 0.56, 0.4],
    ] as const),
  ],
  [
    ...([3500, [0.36, 0.02, 0.012], [0.84, 0.135, 0.014]] as const),
    ...([
      [1, 0.66, 0.2],
      [1, 0.18, 0.04],
      [1, 0.66, 0.44],
    ] as const),
  ],
  [
    ...([4500, [0.36, 0.035, 0.004], [0.98, 0.27, 0.022]] as const),
    ...([
      [1, 0.82, 0.36],
      [1, 0.3, 0.04],
      [1, 0.77, 0.51],
    ] as const),
  ],
  [
    ...([5700, [0.52, 0.12, 0.0], [1, 0.53, 0.03]] as const),
    ...([
      [1, 0.93, 0.55],
      [1, 0.4, 0.05],
      [1, 0.87, 0.61],
    ] as const),
  ],
  [
    ...([8600, [0.24, 0.28, 0.42], [0.76, 0.8, 0.88]] as const),
    ...([
      [1, 1, 1],
      [0.78, 0.84, 0.97],
      [0.92, 0.95, 1],
    ] as const),
  ],
  [
    ...([22000, [0.02, 0.06, 0.5], [0.14, 0.38, 1]] as const),
    ...([
      [0.82, 0.92, 1],
      [0.16, 0.38, 1],
      [0.66, 0.79, 1],
    ] as const),
  ],
] as unknown as readonly Step[];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const WHITE: Rgb = [1, 1, 1],
  BLACK: Rgb = [0, 0, 0];
const hex = (text: string): Rgb =>
  [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16) / 255) as never;
/** Everything about a star that its picture needs. */
export function starLook(
  appearance: string | undefined,
  traits: StarTraits = {},
): StarLook | undefined {
  const own = starKind(appearance);
  if (!own) return undefined;
  const at = Math.max(
      COLOURS[0]![0],
      Math.min(
        COLOURS[COLOURS.length - 1]![0],
        traits.temperatureK ?? own.temperatureK,
      ),
    ),
    next = Math.max(
      1,
      COLOURS.findIndex(([k]) => k >= at),
    ),
    [from, ...a] = COLOURS[next - 1]!,
    [to, ...b] = COLOURS[next]!,
    // Between two colours by the logarithm, as temperatures are felt.
    part = Math.log(at / from) / Math.log(to / from);
  let [deep, body, core, corona, light] = a.map((c, i) =>
    mix(c, b[i]!, part),
  ) as [Rgb, Rgb, Rgb, Rgb, Rgb];
  if (traits.colour) {
    body = corona = hex(traits.colour);
    deep = mix(body, BLACK, 0.68);
    core = mix(body, WHITE, 0.72);
    light = mix(body, WHITE, 0.45);
  }
  const age = traits.ageGyr ?? own.ageGyr;
  return {
    sort: own.sort,
    ...{ deep, body, core, corona, light, own: own.own },
    wild: Math.min(1, own.wild * Math.max(0.15, 1 - age / own.lifeGyr)),
  };
}
