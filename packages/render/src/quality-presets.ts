import type { FightDetail } from "./fight-budget";
import type { LocalLightLimit } from "./local-light-budget";

export const PRESETS = ["low", "medium", "high", "ultra"] as const;
export type Preset = (typeof PRESETS)[number];
export const FOG_MOTIONS = ["off", "low", "full"] as const;
export type FogMotion = (typeof FOG_MOTIONS)[number];
export const RENDER_SCALES = [0.5, 0.67, 0.75, 0.85, 1, 1.25, 1.5] as const;
const toggle = [false, true] as const;
const distance = [0.5, 0.75, 1, 1.5] as const;
export const CHOICES = {
  renderScale: RENDER_SCALES,
  ssao: toggle,
  plastic: toggle,
  clearCoat: toggle,
  glow: toggle,
  shadows: [0, 1, 2, "all"],
  lamps: [2, 4, 8, 12],
  fogMotion: FOG_MOTIONS,
  fogKind: ["auto", "streaks", "smoke"],
  fogDetail: toggle,
  fogSamples: [7, 9, 11],
  fogDots: toggle,
  sky: toggle,
  stars: toggle,
  lightning: toggle,
  effects: toggle,
  cameras: [0, 1, 2, 4],
  screens: [0, 2, 5, "live"],
  reflections: toggle,
  glass: toggle,
  particles: toggle,
  scrap: toggle,
  exhaust: toggle,
  models: distance,
  crowds: [4, 8, 12, 16],
  technology: distance,
  fade: toggle,
  scenery: distance,
  frameLimit: [0, 30, 45, 60, 90, 120, 144],
} as const;
export type Feature = keyof typeof CHOICES;
export type RenderQuality = {
  [K in Feature]: K extends "renderScale"
    ? number
    : (typeof CHOICES)[K][number];
} & { preset: Preset };
export const LIGHTS: Record<Preset, LocalLightLimit> = {
  low: 4,
  medium: 8,
  high: "all",
  ultra: "all",
};
const FIGHTS: Record<Preset, FightDetail> = {
  low: { pieces: 0.4, layers: 1.5 },
  medium: { pieces: 0.65, layers: 2.5 },
  high: { pieces: 1, layers: 4 },
  ultra: { pieces: 1, layers: 6 },
};
/** Without particles any picture has the fights of the lowest one. */
export const fightDetail = (of: Pick<RenderQuality, "preset" | "particles">) =>
  FIGHTS[of.particles ? of.preset : "low"];
const high: RenderQuality = {
  preset: "high",
  renderScale: 1,
  ssao: false,
  plastic: true,
  clearCoat: false,
  glow: true,
  shadows: "all",
  lamps: 8,
  fogMotion: "full",
  fogKind: "auto",
  fogDetail: true,
  fogSamples: 11,
  fogDots: true,
  sky: true,
  stars: true,
  lightning: true,
  effects: true,
  cameras: 4,
  screens: "live",
  reflections: true,
  glass: true,
  particles: true,
  scrap: true,
  exhaust: true,
  models: 1,
  crowds: 12,
  technology: 1,
  fade: true,
  scenery: 1,
  frameLimit: 0,
};
const medium: RenderQuality = {
  ...high,
  preset: "medium",
  renderScale: 0.85,
  shadows: 2,
  lamps: 4,
  fogMotion: "low",
  fogSamples: 9,
  cameras: 2,
  screens: 5,
  models: 0.75,
  crowds: 8,
  technology: 0.75,
  scenery: 0.75,
  reflections: false,
  scrap: false,
  glow: false,
};
export const QUALITY: Readonly<Record<Preset, Readonly<RenderQuality>>> = {
  low: {
    ...medium,
    preset: "low",
    renderScale: 0.67,
    shadows: 1,
    lamps: 2,
    fogMotion: "low",
    fogDetail: false,
    fogSamples: 7,
    fogDots: false,
    sky: false,
    stars: false,
    lightning: false,
    effects: false,
    glass: false,
    cameras: 0,
    screens: 0,
    particles: false,
    exhaust: false,
    models: 0.5,
    crowds: 4,
    technology: 0.5,
    fade: false,
    scenery: 0.5,
  },
  medium,
  high: Object.freeze(high),
  ultra: {
    ...high,
    preset: "ultra",
    renderScale: 1.5,
    ssao: true,
    lamps: 12,
    models: 1.5,
    crowds: 16,
    technology: 1.5,
    scenery: 1.5,
  },
};
// These change shader defines, geometry or the camera pipeline. Build with the
// regular first-frame readiness gate, never on a button press in the world.
export const NEXT_LOAD: readonly Feature[] = [
  "shadows",
  "plastic",
  "clearCoat",
  "ssao",
  "glass",
  "reflections",
  "exhaust",
];
export const FEATURES = Object.keys(CHOICES) as Feature[];
const scenes = new WeakMap<object, Readonly<RenderQuality>>();
export const qualityOf = (scene: object) => scenes.get(scene) ?? QUALITY.high;
export function setSceneQuality(scene: object, value: Readonly<RenderQuality>) {
  scenes.set(scene, value);
}

export const RECOMMENDATION_KEY = "sidereal.graphics.recommended.v1";
export const FIND_KEY = "sidereal.graphics.find.v1";
export function recommendation(storage?: Pick<Storage, "getItem">) {
  try {
    const value = storage?.getItem(RECOMMENDATION_KEY);
    return PRESETS.find((p) => p === value);
  } catch {
    return undefined;
  }
}
export interface QualityControls {
  value: RenderQuality;
  pending: boolean;
  recommended?: Preset;
  /** What this device starts with when nothing was chosen. */
  usual?: Preset;
  queued: boolean;
  fps?: number;
  cpu?: number;
  gpu?: number;
  scale: number;
  change(patch: Partial<RenderQuality>): void;
  find(): void;
}
export const SMOOTHING = {
  low: { mode: "off", samples: 2 },
  medium: { mode: "msaa", samples: 2 },
  high: { mode: "msaa", samples: 4 },
  ultra: { mode: "msaa", samples: 4 },
} as const;
