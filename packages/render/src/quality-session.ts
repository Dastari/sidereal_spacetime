import {
  normalizeRenderQuality,
  applyRenderQualityQuery,
  readStoredRenderQuality,
  RENDER_QUALITY_STORAGE_KEY,
  writeRenderQuality,
} from "./render-quality";
import {
  FIND_KEY,
  LIGHTS,
  NEXT_LOAD,
  PRESETS,
  QUALITY,
  recommendation,
  SMOOTHING,
  type QualityControls,
  type RenderQuality,
} from "./quality-presets";
import { LOCAL_LIGHT_STORAGE_KEY } from "./local-light-budget";
import { ANTIALIASING_STORAGE_KEY } from "./antialiasing-settings";

// Once per page session, including returns to character selection.
let offered = false;
/** Keep URL-only review changes out of later writes, including F3 edits. */
export function qualitySession(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  url?: URL,
) {
  const get = (key: string) => {
    try {
      return storage?.getItem(key);
    } catch {
      return undefined;
    }
  };
  const recommended = recommendation(storage);
  const modest =
    globalThis.matchMedia?.("(pointer: coarse)").matches ||
    get("sidereal.graphics.modest") === "yes";
  const fallback = modest
    ? QUALITY[recommended === "low" ? "low" : "medium"]
    : QUALITY.high;
  let saved = get(RENDER_QUALITY_STORAGE_KEY)
    ? readStoredRenderQuality(storage)
    : { ...fallback };
  let value = applyRenderQualityQuery(saved, url?.search);
  const review = PRESETS.includes(
    url?.searchParams.get("quality") as RenderQuality["preset"],
  );
  let slow = 0,
    until = 0;
  return {
    initial: value,
    lights:
      review || !get(LOCAL_LIGHT_STORAGE_KEY)
        ? LIGHTS[value.preset]
        : undefined,
    smoothing:
      review || !get(ANTIALIASING_STORAGE_KEY)
        ? SMOOTHING[value.preset]
        : undefined,
    edit(patch: Partial<RenderQuality>, active: RenderQuality, defer: boolean) {
      saved = normalizeRenderQuality({ ...saved, ...patch });
      writeRenderQuality(storage, saved);
      value = normalizeRenderQuality({ ...value, ...patch });
      const live = { ...value };
      for (const key of NEXT_LOAD)
        if (defer || !(key in patch))
          Object.assign(live, { [key]: active[key] });
      return live;
    },
    menu(
      active: RenderQuality,
      change: QualityControls["change"],
      scale: number,
    ): QualityControls {
      return {
        value,
        scale,
        pending: NEXT_LOAD.some((k) => value[k] !== active[k]),
        // Character selection can finish its test after this session starts.
        recommended: recommendation(storage),
        usual: fallback.preset,
        queued: !!get(FIND_KEY),
        change,
        find() {
          try {
            storage?.setItem(FIND_KEY, "yes");
          } catch {
            /* Private browsing. */
          }
        },
      };
    },
    sample(now: number, dt: number, fps: number) {
      if (offered || value.preset === "low") return;
      const target = Math.min(60, value.frameLimit || 60);
      slow =
        fps > 0 && fps < target * 0.7 ? slow + dt : Math.max(0, slow - 3 * dt);
      if (slow >= 30) {
        offered = true;
        until = now + 12000;
      }
    },
    hint(now: number) {
      const lower = PRESETS[PRESETS.indexOf(value.preset) - 1];
      return now < until && lower ? lower : undefined;
    },
  };
}
