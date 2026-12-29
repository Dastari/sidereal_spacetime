import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import type { ManagedWindowSpec } from "../../window-manager";
import { iconButton } from "../overlays/parts";
import { drawButton } from "../display/button";
import { drawText, nameText, alpha, textWidth } from "../display/text";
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
    gap = compact ? 8 : 12,
    bh = compact ? Math.max(44, 48 / ui.scale) : 48,
    backFont = compact ? 16 : 17,
    backW = compact
      ? Math.max(bh, Math.ceil(textWidth(ui, "Back", backFont) + 22))
      : 92;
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
        fontSize: backFont,
      },
    );
    start += backW + gap;
  }
  const titleText =
      nameText(spec.title) + (spec.unsaved ? " *" : spec.busy ? " …" : ""),
    titleSize = compact ? 18 : w < 400 ? 19 : 22,
    titleLeast = Math.min(titleSize, 14),
    titleWant = Math.ceil(textWidth(ui, titleText, titleSize)),
    titleNeed = Math.ceil(textWidth(ui, titleText, titleLeast)),
    toolFont = compact ? 15 : 16,
    toolPad = compact ? 20 : 24,
    toolGap = 8;
  const tools = [
    ...(spec.headerAction ? [spec.headerAction] : []),
    ...(spec.headerActions ?? []),
  ];
  const entries = tools.map((a) => {
    const label = a.compactLabel ?? a.label;
    const trailing = a.trailingIcon ? toolFont + 10 : 0;
    const natural = a.icon
      ? bh
      : Math.max(
          bh,
          Math.ceil(textWidth(ui, label, toolFont) + toolPad + trailing),
        );
    return { a, label, natural, width: natural };
  });
  // Title gets its room first; tool buttons take only their words plus padding.
  const rowRoom = Math.max(0, right - start);
  const toolsGap = entries.length * toolGap;
  const toolsWant = entries.reduce((sum, e) => sum + e.natural, 0);
  if (entries.length && titleWant + toolsWant + toolsGap > rowRoom) {
    const minTools = entries.length * bh;
    const maxTitle = Math.max(0, rowRoom - toolsGap - minTools);
    const titleReserve =
      titleWant <= maxTitle
        ? titleWant
        : Math.max(
            Math.min(Math.floor(rowRoom * 0.55), maxTitle),
            Math.min(titleNeed, maxTitle),
          );
    const budget = Math.max(minTools, rowRoom - toolsGap - titleReserve);
    const fixed = entries
      .filter((e) => e.a.icon)
      .reduce((sum, e) => sum + e.natural, 0);
    const flex = entries.filter((e) => !e.a.icon);
    const flexWant = flex.reduce((sum, e) => sum + e.natural, 0);
    const flexBudget = Math.max(flex.length * bh, budget - fixed);
    if (flexWant > flexBudget && flex.length)
      for (const e of flex)
        e.width = Math.max(bh, Math.floor((e.natural * flexBudget) / flexWant));
  }
  for (const { a, label, width } of [...entries].reverse()) {
    right -= width;
    const r = { x: right, y, w: width, h: bh };
    const act = () => a.onActivate(r);
    if (a.icon)
      iconButton(ui, a.id, a.label, a.icon, r, act, {
        disabled: a.disabled,
      });
    else
      drawButton(ui, a.id, label, r, act, {
        disabled: a.disabled,
        trailingIcon: a.trailingIcon,
        fontSize: toolFont,
      });
    right -= toolGap;
  }
  const titleRoom = right - start;
  if (titleRoom > 16)
    drawText(ui, titleText, start, y + (bh - titleSize) / 2, {
      size: titleSize,
      least: titleLeast,
      width: titleRoom,
      color: palette.text,
    });
  let dy = bh + 12;
  if (spec.tabs) {
    drawTabs(ui, spec.id + "-tabs", { x, y: y + dy, w, h: 48 }, spec.tabs);
    dy += 56;
  }
  return { x, y: y + dy, w, h: Math.max(1, h - dy) };
}
