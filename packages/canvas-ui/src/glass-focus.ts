/**
 * Reusable focus navigation, multi-input modality tracking (pointer / keyboard / gamepad),
 * and accessible canvas ARIA label formatting primitives.
 *
 * Plugs directly into `CanvasUI`'s existing `GridNavigation` (`Hit.grid`) contract so
 * any tab bar, card grid, or preview shelf supports Tab, Arrow keys, Home/End, Enter/Space,
 * and gamepad D-pad/A/B/bumpers with disabled-item skipping and focus-visible rings.
 */
import { uiTheme } from "@sidereal/ui/theme";
import { controlCornerCut } from "./component-state";
import type { Rect } from "./layout";
import type { CanvasUI, GridNavigation } from "./toolkit";

const colors = uiTheme.colors;

export type GlassInputModality = "pointer" | "keyboard" | "gamepad";

export type GlassControlRole =
  | "button"
  | "toggle"
  | "tab"
  | "slider"
  | "input"
  | "select"
  | "option"
  | "slot"
  | "card"
  | "region";

export interface GlassA11yMeta {
  readonly role?: GlassControlRole;
  readonly label: string;
  readonly description?: string;
  readonly selected?: boolean;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly expanded?: boolean;
  readonly valueText?: string;
  readonly position?: { readonly index: number; readonly total: number };
}

export interface GlassFocusItem {
  readonly id: string;
  readonly rect: Rect;
  readonly disabled?: boolean;
  readonly skipTab?: boolean;
  readonly label?: string;
}

export interface GlassFocusGroupOptions {
  readonly orientation?: "horizontal" | "vertical" | "grid";
  readonly wrap?: boolean;
  readonly hint?: string;
}

/**
 * Format deterministic, screen-reader-friendly accessibility text for a canvas control.
 * Avoids duplicate punctuation and preserves role, state flags, position and input hint.
 */
export function formatGlassAriaLabel(
  meta: GlassA11yMeta,
  hint?: string,
): string {
  const parts: string[] = [];
  const label = meta.label.trim();
  if (label) parts.push(label);
  if (meta.role && meta.role !== "button") parts.push(meta.role);
  if (meta.valueText) parts.push(meta.valueText.trim());
  if (meta.selected) parts.push("selected");
  if (meta.checked !== undefined)
    parts.push(meta.checked ? "checked" : "unchecked");
  if (meta.expanded !== undefined)
    parts.push(meta.expanded ? "expanded" : "collapsed");
  if (meta.pending) parts.push("pending");
  if (meta.disabled) parts.push("disabled");
  if (meta.position && meta.position.total > 0) {
    parts.push(`${meta.position.index + 1} of ${meta.position.total}`);
  }
  if (meta.description?.trim()) parts.push(meta.description.trim());
  const base = parts.join(", ");
  if (!hint?.trim()) return base;
  return base ? `${base}. ${hint.trim()}` : hint.trim();
}

/**
 * Find the next enabled, tab-eligible item index from `currentIndex`.
 * Returns `-1` when no item in the group can receive focus.
 */
export function nextFocusableIndex(
  items: readonly GlassFocusItem[],
  currentIndex: number,
  step: 1 | -1,
  wrap = true,
): number {
  const count = items.length;
  if (count === 0) return -1;
  const eligible = (i: number) => !items[i].disabled && !items[i].skipTab;

  if (currentIndex < 0 || currentIndex >= count) {
    if (step > 0) {
      for (let i = 0; i < count; i++) if (eligible(i)) return i;
    } else {
      for (let i = count - 1; i >= 0; i--) if (eligible(i)) return i;
    }
    return -1;
  }

  for (let offset = 1; offset <= count; offset++) {
    const raw = currentIndex + step * offset;
    if (!wrap && (raw < 0 || raw >= count))
      return eligible(currentIndex) ? currentIndex : -1;
    const candidate = ((raw % count) + count) % count;
    if (eligible(candidate)) return candidate;
  }
  return -1;
}

/**
 * Deterministic 2D spatial focus movement for arrow keys and gamepad D-pad across grids,
 * wrapped card shelves, and narrow responsive stacks. Always skips disabled items.
 */
export function spatialFocusTarget(
  items: readonly GlassFocusItem[],
  currentId: string,
  direction: "left" | "right" | "up" | "down",
  options: { readonly wrap?: boolean } = {},
): GlassFocusItem | null {
  const enabled = items.filter((item) => !item.disabled && !item.skipTab);
  if (!enabled.length) return null;
  const current = enabled.find((item) => item.id === currentId);
  if (!current) {
    return direction === "left" || direction === "up"
      ? enabled[enabled.length - 1]
      : enabled[0];
  }

  const cx = current.rect.x + current.rect.w / 2;
  const cy = current.rect.y + current.rect.h / 2;

  let best: GlassFocusItem | null = null;
  let bestScore = Infinity;

  for (const candidate of enabled) {
    if (candidate.id === current.id) continue;
    const tx = candidate.rect.x + candidate.rect.w / 2;
    const ty = candidate.rect.y + candidate.rect.h / 2;
    const dx = tx - cx;
    const dy = ty - cy;

    let primary = 0;
    let cross = 0;
    if (direction === "right") {
      if (dx <= 1) continue;
      primary = dx;
      cross = Math.abs(dy);
    } else if (direction === "left") {
      if (dx >= -1) continue;
      primary = -dx;
      cross = Math.abs(dy);
    } else if (direction === "down") {
      if (dy <= 1) continue;
      primary = dy;
      cross = Math.abs(dx);
    } else {
      if (dy >= -1) continue;
      primary = -dy;
      cross = Math.abs(dx);
    }

    // Strongly favour alignment on the orthogonal axis so grid rows/columns stay predictable.
    const score = primary + cross * 2.4;
    if (score < bestScore - 1e-6) {
      bestScore = score;
      best = candidate;
    }
  }

  if (best) return best;
  if (!options.wrap) return current;

  const idx = enabled.findIndex((item) => item.id === current.id);
  if (direction === "right" || direction === "down") {
    return enabled[(idx + 1) % enabled.length];
  }
  return enabled[(idx - 1 + enabled.length) % enabled.length];
}

/**
 * Create a reusable `GridNavigation` focus ring for a group of canvas controls
 * (tab bars, card grids, preview shelves). Works identically for keyboard arrows/Home/End
 * and gamepad D-pad via `CanvasUI`'s existing input pipeline.
 */
export function createGlassFocusRing(
  ui: CanvasUI,
  getItems: () => readonly GlassFocusItem[],
  onFocus: (item: GlassFocusItem) => void,
  options: GlassFocusGroupOptions = {},
): GridNavigation {
  const orientation = options.orientation ?? "grid";
  const wrap = options.wrap ?? true;
  const hint =
    options.hint ??
    (orientation === "horizontal"
      ? "Left and Right arrows or D-pad choose. Enter activates"
      : orientation === "vertical"
        ? "Up and Down arrows or D-pad choose. Enter activates"
        : "Arrow keys or D-pad navigate. Enter activates");

  return {
    hint,
    enter(backward: boolean) {
      const items = getItems();
      const idx = nextFocusableIndex(items, -1, backward ? -1 : 1, wrap);
      if (idx < 0) return;
      ui.focus = items[idx].id;
      onFocus(items[idx]);
    },
    key(code: string) {
      const items = getItems();
      if (!items.length) return false;
      const currentIdx = items.findIndex((item) => item.id === ui.focus);

      if (code === "Home") {
        const first = nextFocusableIndex(items, -1, 1, wrap);
        if (first < 0) return false;
        ui.focus = items[first].id;
        onFocus(items[first]);
        return true;
      }
      if (code === "End") {
        const last = nextFocusableIndex(items, -1, -1, wrap);
        if (last < 0) return false;
        ui.focus = items[last].id;
        onFocus(items[last]);
        return true;
      }

      if (orientation === "horizontal") {
        if (code !== "ArrowLeft" && code !== "ArrowRight") return false;
        const next = nextFocusableIndex(
          items,
          currentIdx,
          code === "ArrowRight" ? 1 : -1,
          wrap,
        );
        if (next < 0) return false;
        ui.focus = items[next].id;
        onFocus(items[next]);
        return true;
      }

      if (orientation === "vertical") {
        if (code !== "ArrowUp" && code !== "ArrowDown") return false;
        const next = nextFocusableIndex(
          items,
          currentIdx,
          code === "ArrowDown" ? 1 : -1,
          wrap,
        );
        if (next < 0) return false;
        ui.focus = items[next].id;
        onFocus(items[next]);
        return true;
      }

      const dirMap: Record<
        string,
        "left" | "right" | "up" | "down" | undefined
      > = {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "up",
        ArrowDown: "down",
      };
      const dir = dirMap[code];
      if (!dir) return false;
      const target = spatialFocusTarget(items, ui.focus, dir, { wrap });
      if (!target) return false;
      ui.focus = target.id;
      onFocus(target);
      return true;
    },
  };
}

/**
 * Draw a high-contrast chamfered focus ring around a focused canvas primitive.
 * Keyboard and gamepad focus receive the full focus-visible ring + corner ticks;
 * pointer focus renders a restrained inner highlight.
 */
export function drawGlassFocusRing(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly modality?: GlassInputModality;
    readonly tone?: string;
    readonly inset?: number;
  } = {},
) {
  if (r.w <= 4 || r.h <= 4) return;
  const modality = options.modality ?? ui.inputModality ?? "keyboard";
  const focusVisible = modality !== "pointer";
  const inset = options.inset ?? (focusVisible ? 2 : 3);
  const x = r.x + inset;
  const y = r.y + inset;
  const w = Math.max(0, r.w - inset * 2);
  const h = Math.max(0, r.h - inset * 2);
  if (w <= 2 || h <= 2) return;

  const cut = controlCornerCut(w, h, uiTheme.frame.cornerCut);
  const tone = options.tone ?? colors.primary;
  const c = ui.ctx;
  c.save();
  c.beginPath();
  c.moveTo(x + cut, y);
  c.lineTo(x + w - cut, y);
  c.lineTo(x + w, y + cut);
  c.lineTo(x + w, y + h - cut);
  c.lineTo(x + w - cut, y + h);
  c.lineTo(x + cut, y + h);
  c.lineTo(x, y + h - cut);
  c.lineTo(x, y + cut);
  c.closePath();

  c.strokeStyle = focusVisible ? tone : colors.border;
  c.lineWidth = focusVisible ? uiTheme.frame.focusWidth : 1;
  if (focusVisible) {
    c.shadowColor = tone;
    c.shadowBlur = modality === "gamepad" ? 6 : 4;
  }
  c.stroke();
  c.shadowBlur = 0;

  if (focusVisible && w >= 24 && h >= 20) {
    c.fillStyle = colors.text;
    c.fillRect(x + cut + 2, y + 1, Math.min(14, w - cut * 2 - 4), 1);
  }
  c.restore();
}
