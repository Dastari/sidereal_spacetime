/**
 * Render-cost switches of the in-game F3 debug window (owner live feedback 2026-09-29: "Rendering/FPS
 * is slow ... an option to disable the plastic effect ... IN the debug menu"). Local presentation
 * preferences only: saved on this device, applied live, never simulation state.
 *
 * - plastic: the molded-plastic finish (molded-plastic.ts); off restores each material's
 *   pre-finish response (pre-#59 metallic/roughness, scene IBL, scene grading) and the rim light;
 * - ssao: the contact-shading SSAO pass (contact-shading.ts); OFF by default for frame rate;
 * - clearCoat: the plastic clear-coat lobe (off by default, as in #59);
 * - glow: bloom (every effect layer);
 * - renderScale: resolution of the 3D picture relative to CSS pixels; the interface always has
 *   all pixels of the screen (world-resolution.ts).
 *
 * - fogMotion: how fine the fog of an area moves with ships and blasts (environment/fog-flow.ts).
 * - fogDots: at the helm and at a window things come out of the fog dot by dot (environment/area-fog.ts). The card
 *   then also works out the fog behind hulls; off, a slice of the fog cuts a rock in two for a moment.
 *
 * URL overrides for reviews and harnesses (not saved): `ao=0|1`, `coat=0|1`, `plastic=0|1`,
 * `glow=0|1`, `renderScale=<0.5..1.5>`, `fogMotion=off|low|full`.
 */
import {
  CHOICES,
  FEATURES,
  PRESETS,
  QUALITY,
  type RenderQuality,
} from "./quality-presets";
export {
  FOG_MOTIONS,
  RENDER_SCALES,
  type RenderQuality,
  type FogMotion,
} from "./quality-presets";
import type { FogMotion } from "./quality-presets";
export const RENDER_QUALITY_DEFAULTS = QUALITY.high;
export const RENDER_SCALE_RANGE = [0.5, 1.5] as const;

/** Furniture geometry is chosen when a deck loads. Both F3 and the builder
 * must agree when there is no override. Bench runs always set an explicit arm. */
export const MERGE_FURNITURE_BY_DEFAULT = false;
export function mergeFurniture(query: URLSearchParams) {
  const value = query.get("chunks");
  return value === null ? MERGE_FURNITURE_BY_DEFAULT : value === "1";
}

/** The canvas owns the phone layout and open windows. Ask it on the frame
 * that would prepare a room, even when the HUD itself need not repaint. */
const roomIdle = new WeakMap<object, () => boolean>();
export function stationIdleInput(scene: object, idle: () => boolean) {
  roomIdle.set(scene, idle);
  return () => roomIdle.delete(scene);
}
export const stationIdle = (scene: object) => roomIdle.get(scene)?.() ?? true;
export const prepareRooms = (query: URLSearchParams) =>
  query.get("roomAhead") !== "0";

/** The body and the F3 reload button share the same default. */
export const skipCoveredGaitTracks = (query: URLSearchParams) =>
  query.get("gaitTracks") !== "0";

export const RENDER_QUALITY_STORAGE_KEY = "sidereal.renderQuality.v1";

/** Require a steady lead before replacing a dressed walker at the detail boundary. */
export const steadyCrewDetails = (query: URLSearchParams) =>
  query.get("steadyCrew") !== "0";

/** Compare equal crew bounds in the picture and the sun projection. */
export const shareCrewBounds = (query: URLSearchParams) =>
  query.get("crewBounds") !== "0";

type Store = Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">>;

function clampScale(value: unknown) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return RENDER_QUALITY_DEFAULTS.renderScale;
  return (
    Math.round(
      Math.min(RENDER_SCALE_RANGE[1], Math.max(RENDER_SCALE_RANGE[0], n)) * 100,
    ) / 100
  );
}

/** Coerce any stored/partial value into a complete, valid preference. */
export function normalizeRenderQuality(value: unknown): RenderQuality {
  const v = (value && typeof value === "object" ? value : {}) as Record<
    string,
    unknown
  >;
  const preset = PRESETS.find((p) => p === v.preset) ?? "high";
  const result = { ...QUALITY[preset] };
  for (const key of FEATURES) {
    if ((CHOICES[key] as readonly unknown[]).includes(v[key]))
      Object.assign(result, { [key]: v[key] });
  }
  if (v.renderScale !== undefined)
    result.renderScale = clampScale(v.renderScale);
  return result;
}
/** Whoever draws fewer pixels or smooths nothing has a weak card: the fog then moves in its coarse step. */
export const fogMotionNow = (
  { fogMotion, renderScale }: RenderQuality,
  smooth: boolean,
): FogMotion =>
  fogMotion === "full" && (renderScale < 1 || !smooth) ? "low" : fogMotion;

/** Saved preference (defaults when absent/blocked/corrupt). */
export function readStoredRenderQuality(storage: Store | undefined) {
  try {
    const raw = storage?.getItem(RENDER_QUALITY_STORAGE_KEY);
    return normalizeRenderQuality(raw ? JSON.parse(raw) : undefined);
  } catch {
    return normalizeRenderQuality(undefined);
  }
}

/** URL overrides (reviews/harness) layered over a preference; not persisted. */
export function applyRenderQualityQuery(
  quality: RenderQuality,
  search = "",
): RenderQuality {
  const q = new URLSearchParams(search);
  const preset = PRESETS.find((p) => p === q.get("quality"));
  const result = { ...(preset ? QUALITY[preset] : quality) };
  for (const key of FEATURES) {
    const raw = q.get(
      key === "ssao" ? "ao" : key === "clearCoat" ? "coat" : key,
    );
    if (raw === null) continue;
    if (key === "renderScale") {
      result.renderScale = clampScale(raw);
      continue;
    }
    const choice = (CHOICES[key] as readonly unknown[]).find((value) =>
      typeof value === "boolean"
        ? (value ? ["1", "on"] : ["0", "off"]).includes(raw)
        : String(value) === raw,
    );
    if (choice !== undefined) Object.assign(result, { [key]: choice });
  }
  return result;
}

export function writeRenderQuality(
  storage: Store | undefined,
  quality: RenderQuality,
) {
  try {
    storage?.setItem?.(
      RENDER_QUALITY_STORAGE_KEY,
      JSON.stringify(normalizeRenderQuality(quality)),
    );
  } catch {
    /* Device storage can be blocked; the preference then lasts for this page. */
  }
}

/** As many pixels as a window of 1280 by 720 draws. */
const SMALL_SCREEN = 1280 * 720;
/** A phone has two or three pixels where the page counts one. Its 3D picture gets
 * more of them too, but never more than a small window draws. */
export const smallScreenPixels = (w: number, h: number, pixelRatio = 1) =>
  w > 0 && h > 0
    ? Math.max(
        1,
        Math.min(pixelRatio || 1, 2, Math.sqrt(SMALL_SCREEN / (w * h))),
      )
    : 1;

/** Conservative allowance for colour, depth, MSAA and intermediate targets.
 * Never downscale the existing 1x view to fit a supersampling request. */
export function limitedScale(
  scale: number,
  w: number,
  h: number,
  maxSize: number,
  memoryGB = 4,
) {
  if (scale <= 1 || !w || !h) return scale;
  const pixels = Math.min(12, Math.max(3, memoryGB * 1.5)) * 1e6;
  return Math.max(
    1,
    Math.min(scale, maxSize / w, maxSize / h, Math.sqrt(pixels / (w * h))),
  );
}
export {
  SMOOTHING,
  QUALITY,
  PRESETS,
  CHOICES,
  LIGHTS,
  NEXT_LOAD,
  FEATURES,
  type QualityControls,
  type Feature,
  type Preset,
} from "./quality-presets";

export function deviceQuality() {
  try {
    return applyRenderQualityQuery(
      readStoredRenderQuality(globalThis.localStorage),
      globalThis.location?.search,
    );
  } catch {
    return RENDER_QUALITY_DEFAULTS;
  }
}
