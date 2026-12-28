import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import type { ManagedWindowSpec } from "../../window-manager";
import { iconButton } from "../overlays/parts";
import { drawButton } from "../display/button";
import { drawText, nameText, alpha } from "../display/text";
import { drawTabs } from "../overlays/tabs";

export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
const zero = { left: 0, right: 0, top: 0, bottom: 0 };
const cached = new WeakMap<CanvasUI, { size: string; edges: Insets }>();
function safe(ui: CanvasUI) {
  const size = ui.width + ":" + ui.height + ":" + ui.scale;
  const previous = cached.get(ui);
  if (previous?.size === size) return previous.edges;
  if (!globalThis.getComputedStyle || !ui.canvas.style.setProperty) return zero;
  const edges = { ...zero };
  const css = getComputedStyle(ui.canvas);
  for (const key of Object.keys(edges) as (keyof Insets)[]) {
    const prop = "--sidereal-safe-" + key;
    ui.canvas.style.setProperty(prop, "env(safe-area-inset-" + key + ", 0px)");
    edges[key] = parseFloat(css.getPropertyValue(prop)) || 0;
  }
  cached.set(ui, { size, edges });
  return edges;
}
export function safeRect(
  bounds: Rect,
  scale: number,
  edges: Insets = zero,
): Rect {
  const tall = bounds.h > bounds.w;
  const side = tall ? 18 : bounds.w * scale >= 800 ? 48 : 26;
  const left = Math.max(side, edges.left + 8) / scale,
    right = Math.max(side, edges.right + 8) / scale;
  const top = Math.max(tall ? 32 : 8, edges.top + 6) / scale,
    bottom = Math.max(tall ? 30 : 14, edges.bottom + 6) / scale;
  return {
    x: bounds.x + left,
    y: bounds.y + top,
    w: Math.max(1, bounds.w - left - right),
    h: Math.max(1, bounds.h - top - bottom),
  };
}
export function room(
  ui: CanvasUI,
  bounds: Rect = { x: 0, y: 0, w: ui.width, h: ui.height },
) {
  return safeRect(bounds, ui.scale, safe(ui));
}
type Page = Pick<
  ManagedWindowSpec,
  | "title"
  | "id"
  | "headerActions"
  | "headerAction"
  | "closable"
  | "closeDisabled"
  | "tabs"
  | "busy"
  | "unsaved"
>;
export function frame(
  ui: CanvasUI,
  spec: Page,
  back: () => void,
  bounds: Rect = { x: 0, y: 0, w: ui.width, h: ui.height },
): Rect {
  const { x, y, w, h } = room(ui, bounds);
  ui.panels.push(bounds);
  ui.ctx.fillStyle = alpha(uiTheme.colors.background, 0.96);
  ui.ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
  const compact = w < 315 || h < 300,
    backW = compact ? 68 : 92,
    bh = compact ? Math.max(36, 48 / ui.scale) : 48;
  let start = x,
    right = x + w;
  if (spec.closable !== false) {
    drawButton(
      ui,
      spec.id + "-close",
      "Back",
      { x, y, w: backW, h: bh },
      back,
      {
        icon: compact ? undefined : "arrow-left",
        disabled: spec.closeDisabled,
        fontSize: 17,
      },
    );
    start += backW + 12;
  }
  const tools = [
    ...(spec.headerAction ? [spec.headerAction] : []),
    ...(spec.headerActions ?? []),
  ];
  for (const a of tools.reverse()) {
    const width = a.icon ? 48 : Math.min(150, (w - 112) / tools.length - 8);
    right -= width;
    const r = { x: right, y, w: width, h: bh };
    const act = () => a.onActivate(r);
    if (a.icon)
      iconButton(ui, a.id, a.label, a.icon, r, act, {
        disabled: a.disabled,
      });
    else
      drawButton(ui, a.id, a.compactLabel ?? a.label, r, act, {
        disabled: a.disabled,
        trailingIcon: a.trailingIcon,
        fontSize: 16,
      });
    right -= 8;
  }
  if (right - start > 40)
    drawText(
      ui,
      nameText(spec.title) + (spec.unsaved ? " *" : spec.busy ? " …" : ""),
      start,
      y + (bh - 22) / 2,
      { size: w < 400 ? 19 : 22, width: right - start, color: palette.text },
    );
  let dy = bh + 12;
  if (spec.tabs) {
    drawTabs(ui, spec.id + "-tabs", { x, y: y + dy, w, h: 48 }, spec.tabs);
    dy += 56;
  }
  return { x, y: y + dy, w, h: Math.max(1, h - dy) };
}
