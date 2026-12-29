import type {
  AntialiasingSettings,
  AntialiasingSnapshot,
} from "@sidereal/render/antialiasing-settings";
import { drawSegmented } from "./kit/choices/toggles";
import { drawSettingRow } from "./kit/forms/settings";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

export interface AntialiasingControls {
  state: AntialiasingSnapshot;
  set(patch: Partial<AntialiasingSettings>): void;
}
const modes = [
  ["off", "Off"],
  ["fxaa", "FXAA"],
  ["msaa", "MSAA"],
  ["msaa-fxaa", "Both"],
  ["taa", "TAA"],
  ["ssaa", "SSAA"],
] as const;
const about = {
  off: "Light · Leaves model edges sharp.",
  fxaa: "Light · Smooths the finished image.",
  msaa: "Heavy · Smooths model edges. More samples cost more.",
  "msaa-fxaa": "Heavy · Smooths model edges and the finished image.",
  taa: "Medium · Smooths over several frames. Resets on camera changes.",
  ssaa: "Heavy · Draws at twice the width and height, 4× the pixels.",
};
/** What the renderer really does, which can differ from the request. */
export function activeAntialiasing({ effective }: AntialiasingSnapshot) {
  if (effective.mode === "off") return "Off";
  if (effective.mode === "ssaa") return "SSAA, 4× pixels";
  if (effective.mode === "msaa" || effective.mode === "msaa-fxaa")
    return `${effective.samples}× MSAA${effective.fxaa ? " + FXAA" : ""}`;
  return effective.mode.toUpperCase();
}
/** Requested mode and actual result stay distinct. Returns the height used. */
export function drawAntialiasingMenu(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  controls?: AntialiasingControls,
  base?: AntialiasingSettings,
  /** WebGPU always takes four samples, so there is nothing to choose. */
  fixedSamples = false,
) {
  const state = controls?.state;
  const mode = state?.requested.mode ?? "off";
  const sampled = mode === "msaa" || mode === "msaa-fxaa";
  const fallback = state?.error ?? state?.effective.reason;
  let y = r.y;
  y += drawSettingRow(
    ui,
    "graphics-aa",
    { ...r, y },
    {
      label: "Antialiasing",
      reset:
        base && mode !== base.mode
          ? () => controls?.set({ mode: base.mode })
          : undefined,
      description: state
        ? state.pending
          ? "Preparing…"
          : `${fallback ?? about[mode]} Active: ${activeAntialiasing(state)}.`
        : undefined,
      blocked: controls ? undefined : "Not available on this device.",
      controlWidth: 372,
      control: (box) =>
        (ui.phone?.graphicChoices ?? drawSegmented)(ui, "graphics-aa", box, {
          label: "Antialiasing",
          options: modes.map(([value, label]) => ({
            value,
            label,
            description: about[value],
          })),
          value: mode,
          disabled: !controls,
          change: (value) => controls?.set({ mode: value }),
        }),
    },
  );
  if (fixedSamples) return y - r.y;
  y += drawSettingRow(
    ui,
    "graphics-aa-samples",
    { ...r, y },
    {
      label: "MSAA samples",
      reset:
        base && state?.requested.samples !== base.samples
          ? () => controls?.set({ samples: base.samples })
          : undefined,
      description: sampled
        ? "Heavy · More samples make edges smoother."
        : "Only used with MSAA.",
      controlWidth: 200,
      control: (box) =>
        (ui.phone?.graphicChoices ?? drawSegmented)(
          ui,
          "graphics-aa-samples",
          box,
          {
            label: "MSAA samples",
            options: (["2", "4", "8"] as const).map((value) => ({
              value,
              label: value + "×",
            })),
            value: String(state?.requested.samples ?? 4) as "2" | "4" | "8",
            disabled: !controls || !sampled,
            change: (value) =>
              controls?.set({ samples: Number(value) as 2 | 4 | 8 }),
          },
        ),
    },
  );
  return y - r.y;
}
