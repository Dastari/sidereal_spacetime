import {
  LOCAL_LIGHT_LIMITS,
  type LocalLightLimit,
} from "@sidereal/render/local-light-budget";
import {
  GRAPHICS_DEFAULTS,
  GRAPHICS_RANGES,
  type GraphicsSettings,
} from "@sidereal/render/graphics-settings-data";
import type { FogMotion } from "@sidereal/render/render-quality";
import {
  drawAntialiasingMenu,
  type AntialiasingControls,
} from "./antialiasing-menu";
import { drawSlider, sliderHeight } from "./kit/choices/sliders";
import { drawSegmented } from "./kit/choices/toggles";
import { drawButton, drawSectionHeading } from "./kit/display";
import { drawSettingRow } from "./kit/forms/settings";
import type { Rect } from "./layout";
import {
  drawRendererSetting,
  type RenderBackendControls,
} from "./render-backend-menu";
import type { CanvasUI } from "./toolkit";

/** Fog that moves with ships and blasts. */
export interface FogMotionControls {
  state: FogMotion;
  set(motion: FogMotion): void;
}
const fogMotions: readonly {
  value: FogMotion;
  label: string;
  description: string;
}[] = [
  { value: "off", label: "Off", description: "The fog stands still." },
  { value: "low", label: "Low", description: "Coarse, for a weak card." },
  { value: "full", label: "Full", description: "Fine wakes and whirls." },
];
/** Returns the height used. */
export function drawGraphicsMenu(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  settings: GraphicsSettings | undefined,
  set: ((patch: Partial<GraphicsSettings>) => void) | undefined,
  reset: (() => void) | undefined,
  localLimit: LocalLightLimit = "all",
  setLocalLimit?: (limit: LocalLightLimit) => void,
  antialiasing?: AntialiasingControls,
  backend?: RenderBackendControls,
  fog?: FogMotionControls,
) {
  const value = settings ?? GRAPHICS_DEFAULTS;
  let y = r.y;
  const heading = (title: string) => {
    if (y > r.y) y += 20;
    y += drawSectionHeading(ui, { ...r, y, h: 18 }, title) + 12;
  };
  heading("Image");
  const columns = r.w >= 520 ? 2 : 1;
  const w = (r.w - 28 * (columns - 1)) / columns;
  let rowHeight = 0;
  (Object.keys(GRAPHICS_DEFAULTS) as (keyof GraphicsSettings)[]).forEach(
    (key, i) => {
      const [lo, hi] = GRAPHICS_RANGES[key];
      const slider = {
        label: key[0].toUpperCase() + key.slice(1),
        value: value[key],
        min: lo,
        max: hi,
        step: 0.01,
        format: (v: number) => Math.round(v * 100) + "%",
        disabled: !set,
        change: (v: number) => set?.({ [key]: Math.round(v * 100) / 100 }),
      };
      rowHeight = sliderHeight(ui, slider) + 10;
      drawSlider(
        ui,
        "graphics-" + key,
        {
          x: r.x + (i % columns) * (w + 28),
          y: y + Math.floor(i / columns) * rowHeight,
          w,
          h: rowHeight - 10,
        },
        slider,
      );
    },
  );
  y += Math.ceil(4 / columns) * rowHeight;
  heading("Rendering");
  y += drawSettingRow(
    ui,
    "graphics-local-lights",
    { ...r, y },
    {
      label: "Local lights",
      description: "Cabin and equipment lights drawn at once.",
      controlWidth: 300,
      control: (box) =>
        drawSegmented(ui, "graphics-local-lights", box, {
          label: "Local lights",
          options: LOCAL_LIGHT_LIMITS.map((limit) => ({
            value: String(limit),
            label: limit === "all" ? "All" : limit === 0 ? "Off" : `${limit}`,
          })),
          value: String(localLimit),
          disabled: !setLocalLimit,
          change: (next) =>
            setLocalLimit?.(
              LOCAL_LIGHT_LIMITS.find((limit) => String(limit) === next)!,
            ),
        }),
    },
  );
  y += drawSettingRow(
    ui,
    "graphics-fog-motion",
    { ...r, y },
    {
      label: "Moving fog",
      description:
        "Ships, missiles and blasts push fog aside. Off with reduced motion.",
      controlWidth: 240,
      control: (box) =>
        drawSegmented(ui, "graphics-fog-motion", box, {
          label: "Moving fog",
          options: fogMotions,
          value: fog?.state ?? "full",
          disabled: !fog,
          change: (next) => fog?.set(next),
        }),
    },
  );
  y += drawAntialiasingMenu(ui, { ...r, y }, antialiasing);
  y += drawRendererSetting(ui, { ...r, y }, backend);
  y += 16;
  const changed =
    Object.values(value).some((v) => v !== 1) ||
    localLimit !== "all" ||
    (!!fog && fog.state !== "full") ||
    (!!backend && backend.state.requested !== "webgl") ||
    (!!antialiasing &&
      (antialiasing.state.requested.mode !== "msaa" ||
        antialiasing.state.requested.samples !== 4));
  drawButton(
    ui,
    "graphics-reset",
    "Reset graphics",
    { x: r.x, y, w: Math.min(r.w, 220), h: 38 },
    () => reset?.(),
    {
      icon: "rotate-ccw",
      disabled: !reset || !changed,
      reason: reset && !changed ? "Everything is at its default" : undefined,
      confirmation: {
        title: "Reset graphics?",
        message:
          "Restore display settings, antialiasing and local lights to their defaults on this device.",
        accept: "Reset graphics",
      },
    },
  );
  return y + 38 - r.y;
}
