import { themed, uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawIcon, type KitIcon } from "./icon";
import {
  alpha,
  chamfer,
  drawText,
  textWidth,
  toneColor,
  type KitTone,
} from "./text";

/** Short status label. Returns its width. */
export function drawBadge(
  ui: CanvasUI,
  x: number,
  y: number,
  label: string,
  options: {
    readonly tone?: KitTone;
    readonly icon?: KitIcon;
    /** Filled, for the single most important badge in a group. */
    readonly solid?: boolean;
    readonly color?: string;
    readonly width?: number;
    readonly align?: "left" | "right";
  } = {},
) {
  const h = 20;
  const color = options.color ?? toneColor(options.tone ?? "neutral");
  const mark = options.icon ? 16 : 0;
  const w = Math.min(
    options.width ?? Infinity,
    textWidth(ui, label, 12, "label", 0.4) + mark + 14,
  );
  const r = { x: options.align === "right" ? x - w : x, y, w, h };
  const c = ui.ctx;
  c.save();
  chamfer(ui, r, 4);
  c.fillStyle = options.solid ? color : alpha(color, 0.16);
  c.fill();
  c.strokeStyle = alpha(color, options.solid ? 1 : 0.7);
  c.lineWidth = 1;
  c.stroke();
  const ink = options.solid ? uiTheme.surface.panelBottom : color;
  if (options.icon)
    drawIcon(ui, { x: r.x + 6, y: y + 4, w: 12, h: 12 }, options.icon, {
      color: ink,
    });
  drawText(ui, label, r.x + 7 + mark, y + 4, {
    size: 12,
    color: ink,
    tracking: 0.4,
    width: w - mark - 12,
  });
  c.restore();
  return w;
}

export type Presence = "online" | "away" | "busy" | "offline" | "unknown";
const presenceTone: Readonly<Record<Presence, string>> = themed(() => ({
  online: uiTheme.colors.success,
  away: uiTheme.colors.warning,
  busy: uiTheme.colors.danger,
  offline: uiTheme.colors.textMuted,
  unknown: uiTheme.colors.textMuted,
}));
/** Each state has its own shape: full, half, barred, ring and dashed ring. */
export function drawStatusDot(
  ui: CanvasUI,
  x: number,
  y: number,
  status: Presence,
  options: {
    readonly size?: number;
    readonly label?: string;
    /** Background behind the dot, when it sits on a picture. */
    readonly halo?: string;
    readonly color?: string;
  } = {},
) {
  const size = options.size ?? 10,
    radius = size / 2,
    cx = x + radius,
    cy = y + radius;
  const c = ui.ctx;
  const color = options.color ?? presenceTone[status];
  c.save();
  if (options.halo) {
    c.fillStyle = options.halo;
    c.beginPath();
    c.arc(cx, cy, radius + 2, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = c.strokeStyle = color;
  c.lineWidth = Math.max(1.5, size * 0.18);
  c.beginPath();
  if (status === "online" || status === "busy") {
    c.arc(cx, cy, radius, 0, Math.PI * 2);
    c.fill();
    if (status === "busy") {
      c.fillStyle = uiTheme.surface.panelBottom;
      c.fillRect(cx - radius * 0.55, cy - size * 0.1, radius * 1.1, size * 0.2);
    }
  } else {
    if (status === "unknown") c.setLineDash([2, 2]);
    c.arc(cx, cy, radius - c.lineWidth / 2, 0, Math.PI * 2);
    c.stroke();
    if (status === "away") {
      c.beginPath();
      c.arc(cx, cy, radius * 0.72, Math.PI / 2, Math.PI * 1.5);
      c.fill();
    }
  }
  c.restore();
  if (!options.label) return size;
  return (
    size +
    7 +
    drawText(ui, options.label, x + size + 7, cy - 7, {
      size: 14,
      color: status === "offline" ? uiTheme.colors.textMuted : palette.text,
    })
  );
}

export const tagWidth = (
  ui: CanvasUI,
  label: string,
  options: {
    readonly icon?: KitIcon;
    /** Keep room for the check mark, so selecting does not move its neighbours. */
    readonly selectable?: boolean;
    readonly remove?: () => void;
  } = {},
) =>
  textWidth(ui, label, 13) +
  20 +
  (options.icon || options.selectable ? 18 : 0) +
  (options.remove ? 20 : 0);

/** A label that can be pressed, selected or removed. */
export function drawTag(
  ui: CanvasUI,
  id: string,
  r: Rect,
  label: string,
  options: {
    readonly tone?: KitTone;
    readonly icon?: KitIcon;
    readonly selected?: boolean;
    readonly disabled?: boolean;
    readonly press?: () => void;
    readonly remove?: () => void;
  } = {},
) {
  const c = ui.ctx;
  const live = !options.disabled && !!options.press;
  const active = live && (ui.hover === id || ui.focus === id);
  const color = options.disabled
    ? uiTheme.colors.textMuted
    : toneColor(options.tone ?? (options.selected ? "primary" : "neutral"));
  c.save();
  chamfer(ui, r, 5);
  c.fillStyle = options.selected
    ? uiTheme.surface.raised
    : active
      ? alpha(color, 0.22)
      : alpha(color, 0.08);
  c.fill();
  c.strokeStyle = alpha(color, options.selected || active ? 1 : 0.55);
  c.lineWidth = options.selected ? 1.5 : 1;
  c.stroke();
  let x = r.x + 10;
  const mark = options.selected ? "check" : options.icon;
  if (mark) {
    drawIcon(ui, { x: x - 2, y: r.y + (r.h - 14) / 2, w: 14, h: 14 }, mark, {
      color,
    });
    x += 16;
  }
  const end = r.x + r.w - (options.remove ? 24 : 8);
  if (!mark && !options.remove)
    x = Math.max(x, r.x + (r.w - textWidth(ui, label, 13)) / 2);
  drawText(ui, label, x, r.y + (r.h - 13) / 2, {
    size: 13,
    color: options.disabled
      ? color
      : options.tone && !options.selected
        ? color
        : palette.text,
    width: end - x,
  });
  c.restore();
  if (options.press)
    ui.hits.push({
      id,
      rect: { ...r, w: r.w - (options.remove ? 24 : 0) },
      label: label + (options.selected ? ", selected" : ""),
      a11y: { role: "toggle", label, checked: !!options.selected },
      disabled: options.disabled,
      action: options.press,
    });
  if (!options.remove) return;
  const off = id + "-remove";
  const hot = !options.disabled && (ui.hover === off || ui.focus === off);
  drawIcon(
    ui,
    { x: r.x + r.w - 20, y: r.y + (r.h - 12) / 2, w: 12, h: 12 },
    "close",
    { color: hot ? palette.text : color },
  );
  ui.hits.push({
    id: off,
    rect: { x: r.x + r.w - 24, y: r.y, w: 24, h: r.h },
    label: "Remove " + label,
    disabled: options.disabled,
    action: options.remove,
  });
}
