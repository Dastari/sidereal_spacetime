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
import { palette } from "./toolkit";
import type { Rect } from "./layout";
export interface RenderBackendControls {
  state: RenderBackendSnapshot;
  set(value: RenderBackendChoice): void;
  apply(): void;
}
/** Height used by the F3 Visuals tab. */
export const RENDER_BACKEND_COMPACT_HEIGHT = 158;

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
        drawSegmented(ui, "graphics-renderer", box, {
          label: "Renderer",
          options: RENDER_BACKEND_CHOICES.map((value) => ({
            value,
            label: renderBackendLabel(value),
          })),
          value: state?.requested ?? "auto",
          disabled: !controls,
          change: (value) => controls?.set(value),
        }),
    });
  if (controls && state?.reloadRequired) {
    drawButton(
      ui,
      "graphics-renderer-apply",
      "Reload game to apply",
      { x: r.x, y: y + 10, w: Math.min(r.w, 260), h: 38 },
      controls.apply,
      { variant: "primary", icon: "refresh" },
    );
    y += 48;
  }
  return y - r.y;
}

/** The F3 layout, whose scroll viewport registers only controls it fully
 * contains (`visible`). */
export function drawRenderBackendMenu(
  ui: CanvasUI,
  r: Rect,
  controls: RenderBackendControls | undefined,
  { visible = () => true }: { visible?: (b: Rect) => boolean } = {},
) {
  ui.text("RENDERER", r.x, r.y, 11, palette.muted, r.w);
  if (!controls) {
    ui.text(
      "Renderer controls unavailable",
      r.x,
      r.y + 30,
      13,
      palette.muted,
      r.w,
    );
    return;
  }
  const h = 28;
  const width = (r.w - 12) / 3;
  RENDER_BACKEND_CHOICES.forEach((backend, i) => {
    const b = { x: r.x + i * (width + 6), y: r.y + 22, w: width, h };
    if (!visible(b)) return;
    ui.button(
      "graphics-renderer-" + backend,
      renderBackendLabel(backend),
      b,
      () => controls.set(backend),
      { selected: controls.state.requested === backend },
    );
  });
  const infoY = r.y + 60;
  ui.text(
    `Active: ${renderBackendReadout(controls.state)}`,
    r.x,
    infoY,
    12,
    palette.blue,
    r.w,
  );
  if (controls.state.reason)
    ui.paragraph(controls.state.reason, { ...r, y: infoY + 20, h: 36 }, 11);
  if (controls.state.reloadRequired) {
    const b = { ...r, y: infoY + 60, h };
    if (visible(b))
      ui.button(
        "graphics-renderer-apply",
        "Reload game to apply",
        b,
        controls.apply,
      );
  }
}
