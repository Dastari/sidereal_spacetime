/** What a player chooses in the settings, and what each choice stores (#3039). A choice may stand for
 * several older ones. Their values stay as they were saved: whoever had a mix keeps it until the
 * player chooses something else. */
import type {
  AntialiasingSettings,
  AntialiasingSnapshot,
} from "@sidereal/render/antialiasing-settings";
import type { LocalLightLimit } from "@sidereal/render/local-light-budget";
import {
  FEATURES,
  LIGHTS,
  QUALITY,
  SMOOTHING,
  type Feature,
  type Preset,
  type QualityControls,
  type RenderQuality,
} from "@sidereal/render/quality-presets";

/** All that decides how much is drawn. */
export type Detail = Omit<RenderQuality, "preset"> & {
  readonly lights: LocalLightLimit;
};
type Key = keyof Detail;
export const detailOf = (
  value: RenderQuality,
  lights: LocalLightLimit,
): Detail => ({ ...value, lights });
const usual = (preset: Preset) => detailOf(QUALITY[preset], LIGHTS[preset]);

export interface Merged {
  readonly id: string;
  readonly label: string;
  readonly note?: string;
  readonly keys: readonly Key[];
  /** The preset a step takes its values from. */
  readonly steps: readonly (readonly [
    value: string,
    label: string,
    from: Preset,
  ])[];
  /** The step that each preset itself stands on. */
  readonly own: Readonly<Record<Preset, string>>;
}
const percent = [
  ["50", "50%", "low"],
  ["75", "75%", "medium"],
  ["100", "100%", "high"],
  ["150", "150%", "ultra"],
] as const;
/** Every value comes from a preset, so no choice makes a picture that no preset has. */
export const MERGED = {
  lamps: {
    id: "lamps",
    label: "Lamps",
    note: "Lights that shine on what is near them.",
    keys: ["lights", "lamps"],
    steps: [
      ["few", "Few", "low"],
      ["some", "Some", "medium"],
      ["many", "Many", "high"],
    ],
    own: { low: "few", medium: "some", high: "many", ultra: "many" },
  },
  fog: {
    id: "fog",
    label: "Fog and sky",
    keys: ["fogMotion", "fogDetail", "fogSamples", "fogDots", "sky", "stars"],
    steps: [
      ["simple", "Simple", "low"],
      ["medium", "Medium", "medium"],
      ["full", "Full", "high"],
    ],
    own: { low: "simple", medium: "medium", high: "full", ultra: "full" },
  },
  models: {
    id: "models",
    label: "Ships and stations",
    note: "How far away small parts are drawn.",
    keys: ["models", "technology"],
    steps: percent,
    own: { low: "50", medium: "75", high: "100", ultra: "150" },
  },
  screens: {
    id: "screens",
    label: "Screens and cameras",
    keys: ["cameras", "screens"],
    steps: [
      ["still", "Still", "low"],
      ["slow", "Slow", "medium"],
      ["live", "Live", "high"],
    ],
    own: { low: "still", medium: "slow", high: "live", ultra: "live" },
  },
  sparks: {
    id: "sparks",
    label: "Sparks and exhaust",
    keys: ["particles", "scrap", "exhaust"],
    steps: [
      ["off", "Off", "low"],
      ["on", "On", "high"],
    ],
    own: { low: "off", medium: "on", high: "on", ultra: "on" },
  },
} as const satisfies Record<string, Merged>;

const pick = (from: Detail, keys: readonly Key[]) =>
  Object.fromEntries(keys.map((key) => [key, from[key]])) as Partial<Detail>;
/** What a step stores. The step of the preset in use keeps the preset's own values. */
export function stepValues(option: Merged, step: string, preset: Preset) {
  const from =
    option.own[preset] === step
      ? preset
      : option.steps.find(([value]) => value === step)![2];
  return pick(usual(from), option.keys);
}
/** The step the present values stand on. Undefined: the player's own mix. */
export const stepOf = (option: Merged, now: Detail, preset: Preset) =>
  option.steps.find(([value, , from]) =>
    [stepValues(option, value, preset), pick(usual(from), option.keys)].some(
      (values) => option.keys.every((key) => values[key] === now[key]),
    ),
  )?.[0];

const STEPS = [0.5, 0.75, 1, 1.5];
/** The resolutions to choose from: always with the one of the preset and the present one. */
export function resolutions(now: number, preset: Preset) {
  const own = QUALITY[preset].renderScale,
    near = STEPS.filter((v) => Math.abs(v - own) > 0.12);
  return [...new Set([...near, own, now])].sort((a, b) => a - b);
}

export const EDGES = [
  ["off", "Off"],
  ["fxaa", "Simple"],
  ["msaa", "Full"],
] as const;
/** The three steps of smooth edges in the six older modes. The others are an own mix. */
export const edgeOf = ({ mode }: AntialiasingSettings) =>
  EDGES.find(([value]) => value === mode)?.[0];
export function edgeValues(
  step: (typeof EDGES)[number][0],
  preset: Preset,
): Partial<AntialiasingSettings> {
  if (step !== "msaa") return { mode: step };
  const own = SMOOTHING[preset];
  return { mode: step, samples: own.mode === "msaa" ? own.samples : 4 };
}

/** The frame limit is chosen with the screen, not with the detail: a preset leaves it alone. */
const DETAIL = FEATURES.filter((key) => key !== "frameLimit");
export interface Smoothing {
  readonly state: AntialiasingSnapshot;
  set(patch: Partial<AntialiasingSettings>): void;
}
/** Every switch of a quality at once. */
export function applyQuality(
  preset: Preset,
  change: QualityControls["change"],
  setLights?: (v: LocalLightLimit) => void,
  smoothing?: Pick<Smoothing, "set">,
) {
  change({
    preset,
    ...Object.fromEntries(DETAIL.map((key) => [key, QUALITY[preset][key]])),
  });
  setLights?.(LIGHTS[preset]);
  smoothing?.set(SMOOTHING[preset]);
}
/** Whether anything differs from the preset, also what has no choice of its own. */
export function ownMix(
  value: RenderQuality,
  lights: LocalLightLimit,
  smoothing?: AntialiasingSettings,
) {
  const { preset } = value,
    base = QUALITY[preset],
    edges = SMOOTHING[preset];
  return (
    DETAIL.some((key) => value[key] !== base[key]) ||
    lights !== LIGHTS[preset] ||
    (!!smoothing &&
      (smoothing.mode !== edges.mode ||
        (edges.mode !== "off" && smoothing.samples !== edges.samples)))
  );
}
/** Where each of the older choices went. `preset`: only the quality decides it now. `developer`: the
 * diagnostics window has it. */
export const FEATURE_PLACES: Readonly<Record<Feature, string>> = {
  renderScale: "Resolution",
  ssao: "preset",
  plastic: "developer",
  clearCoat: "developer",
  glow: "Glow",
  shadows: "Shadows",
  lamps: "Lamps",
  fogMotion: "Fog and sky",
  fogKind: "developer",
  fogDetail: "Fog and sky",
  fogSamples: "Fog and sky",
  fogDots: "Fog and sky",
  sky: "Fog and sky",
  stars: "Fog and sky",
  lightning: "preset",
  effects: "preset",
  cameras: "Screens and cameras",
  screens: "Screens and cameras",
  reflections: "preset",
  glass: "preset",
  particles: "Sparks and exhaust",
  scrap: "Sparks and exhaust",
  exhaust: "Sparks and exhaust",
  models: "Ships and stations",
  crowds: "People in full detail",
  technology: "Ships and stations",
  fade: "preset",
  scenery: "preset",
  frameLimit: "Frame limit",
};
