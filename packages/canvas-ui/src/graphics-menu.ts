import { type LocalLightLimit } from "@sidereal/render/local-light-budget";
import {
  GRAPHICS_DEFAULTS,
  GRAPHICS_RANGES,
  type GraphicsSettings,
} from "@sidereal/render/graphics-settings-data";
import { drawQuality } from "./graphics-quality";
import type { QualityControls } from "@sidereal/render/render-quality";
import {
  drawAntialiasingMenu,
  type AntialiasingControls,
} from "./antialiasing-menu";
import { drawSlider, sliderHeight } from "./kit/choices/sliders";

import { drawButton, drawSectionHeading } from "./kit/display";

import type { Rect } from "./layout";
import {
  drawRendererSetting,
  type RenderBackendControls,
} from "./render-backend-menu";
import type { CanvasUI } from "./toolkit";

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
  quality?: QualityControls,
) {
  const value = settings ?? GRAPHICS_DEFAULTS;
  let y = r.y;
  const heading = (title: string) => {
    if (y > r.y) y += 20;
    y += drawSectionHeading(ui, { ...r, y, h: 18 }, title) + 12;
  };
  const fixedSamples = backend?.state.active === "webgpu";
  if (quality)
    y += drawQuality(
      ...([ui, r, quality, localLimit, setLocalLimit] as const),
      ...([antialiasing, fixedSamples] as const),
    );
  else
    y += drawAntialiasingMenu(
      ...([ui, { ...r, y }, antialiasing] as const),
      ...([undefined, fixedSamples] as const),
    );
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
  y += drawRendererSetting(ui, { ...r, y }, backend);
  y += 16;
  const changed =
    Object.values(value).some((v) => v !== 1) ||
    localLimit !== "all" ||
    !!quality ||
    (!!backend && backend.state.requested !== "webgl") ||
    (!!antialiasing &&
      (antialiasing.state.requested.mode !== "msaa" ||
        antialiasing.state.requested.samples !== 4));
  drawButton(
    ui,
    "graphics-reset",
    "Reset graphics",
    { x: r.x, y, w: Math.min(r.w, 220), h: ui.phone ? 48 : 38 },
    () => reset?.(),
    {
      icon: "rotate-ccw",
      disabled: !reset || !changed,
      reason: reset && !changed ? "Everything is at its default" : undefined,
      confirmation: {
        title: "Reset graphics?",
        message:
          "Restore HIGH and reset image, antialiasing and renderer settings on this device.",
        accept: "Reset graphics",
      },
    },
  );
  return y + (ui.phone ? 48 : 38) - r.y;
}
