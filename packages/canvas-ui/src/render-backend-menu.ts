import {
  RENDER_BACKEND_CHOICES,
  renderBackendLabel,
  type RenderBackendChoice,
  type RenderBackendSnapshot,
} from "@sidereal/render/render-backend";
import { drawSegmented } from "./kit/choices/toggles";
import { drawButton } from "./kit/display";
import { drawSettingRow } from "./kit/forms/settings";
import type { CanvasUI } from "./toolkit";
import type { Rect } from "./layout";
export interface RenderBackendControls {
  state: RenderBackendSnapshot;
  set(value: RenderBackendChoice): void;
  apply(): void;
}
/** "WebGPU", or "WebGL2 (Auto)" style readout of the active backend and the preference. */
export function renderBackendReadout(state: RenderBackendSnapshot) {
  const active = renderBackendLabel(state.active);
  return state.requested === state.active
    ? active
    : `${active} (${renderBackendLabel(state.requested)})`;
}

/** Auto, WebGPU or WebGL2 for this device. A choice is saved at once; a different
 * backend needs a fresh canvas, so applying it is an explicit reload. */
export function drawRendererSetting(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  controls?: RenderBackendControls,
) {
  const state = controls?.state;
  let y =
    r.y +
    drawSettingRow(ui, "graphics-renderer", r, {
      label: "Renderer",
      description: state
        ? `${state.reason ? state.reason + " " : ""}Active: ${renderBackendReadout(state)}.`
        : undefined,
      blocked: controls ? undefined : "Not available on this device.",
      controlWidth: 260,
      control: (box) =>
        (ui.phone?.graphicChoices ?? drawSegmented)(
          ui,
          "graphics-renderer",
          box,
          {
            label: "Renderer",
            options: RENDER_BACKEND_CHOICES.map((value) => ({
              value,
              label: renderBackendLabel(value),
            })),
            value: state?.requested ?? "auto",
            disabled: !controls,
            change: (value) => controls?.set(value),
          },
        ),
    });
  if (controls && state?.reloadRequired) {
    drawButton(
      ui,
      "graphics-renderer-apply",
      "Reload game to apply",
      { x: r.x, y: y + 10, w: Math.min(r.w, 260), h: ui.phone ? 48 : 38 },
      controls.apply,
      { variant: "primary", icon: "refresh" },
    );
    y += ui.phone ? 58 : 48;
  }
  return y - r.y;
}
