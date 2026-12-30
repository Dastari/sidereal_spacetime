import { uiTheme, withSkin, wornSkin } from "@sidereal/ui/theme";
import { drawGlassFocusRing } from "./glass-focus";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import {
  actionSpoken,
  drawActionText,
  drawText,
  fitText,
  textWidth,
} from "./kit/display/text";
import { plate, rule } from "./kit/overlays/parts";
import { popupPanel } from "./kit/overlays/place";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

export interface ItemAction {
  id: string;
  label: string;
  object?: string;
  detail?: string;
  spoken?: string;
  icon?: KitIcon;
  action: () => void;
  disabled?: boolean;
  danger?: boolean;
  selected?: boolean;
  checked?: boolean;
  hint?: string;
  /** Plain-words explanation when the action is refused/disabled. */
  reason?: string;
  dividerBefore?: boolean;
}

export type ContextMenuPlacement = "side" | "below" | "auto";

export interface ContextMenuLayoutOptions {
  readonly width: number;
  readonly height: number;
  readonly anchor: Rect;
  readonly count: number;
  readonly bounds?: Rect;
  readonly touch?: boolean;
  readonly title?: string;
  readonly subtitle?: string;
  readonly dividers?: number;
  readonly extraHeight?: number;
  readonly placement?: ContextMenuPlacement;
  readonly maxWidth?: number;
}

export function contextMenuLayout(options: ContextMenuLayoutOptions) {
  const {
    width,
    height,
    anchor,
    count,
    bounds,
    touch = false,
    title,
    subtitle,
    dividers = 0,
    extraHeight = 0,
    placement = "side",
  } = options;
  const margin = 8;
  const minX = (bounds?.x ?? 0) + margin;
  const minY = (bounds?.y ?? 0) + margin;
  const maxX = (bounds ? bounds.x + bounds.w : width) - margin;
  const maxY = (bounds ? bounds.y + bounds.h : height) - margin;
  const usableW = Math.max(1, maxX - minX);
  const usableH = Math.max(1, maxY - minY);
  const maxW = options.maxWidth ?? (touch ? 248 : 216);
  const w = Math.max(1, Math.min(maxW, usableW));
  const headerHeight = title ? (subtitle ? 48 : 32) : 0;
  const dividerHeight = dividers > 0 ? 7 : 0;
  const reserved = 8 + headerHeight + dividers * dividerHeight + extraHeight;
  const targetPitch = touch ? 44 : 32;
  const pitch = Math.max(
    1,
    Math.min(
      targetPitch,
      Math.floor((usableH - reserved) / Math.max(1, count)),
    ),
  );
  const h = Math.min(usableH, reserved + count * pitch);

  const trySide = () => {
    const right = anchor.x + anchor.w + 3;
    if (right + w <= maxX) {
      return {
        x: Math.max(minX, Math.min(right, maxX - w)),
        y: Math.max(minY, Math.min(anchor.y, maxY - h)),
        placed: "right" as const,
      };
    }
    const left = anchor.x - w - 3;
    if (left >= minX) {
      return {
        x: Math.max(minX, Math.min(left, maxX - w)),
        y: Math.max(minY, Math.min(anchor.y, maxY - h)),
        placed: "left" as const,
      };
    }
    return undefined;
  };

  const tryVertical = () => {
    const below = anchor.y + anchor.h + 4;
    if (below + h <= maxY) {
      return {
        x: Math.max(minX, Math.min(anchor.x, maxX - w)),
        y: Math.max(minY, below),
        placed: "below" as const,
      };
    }
    const above = anchor.y - h - 4;
    if (above >= minY) {
      return {
        x: Math.max(minX, Math.min(anchor.x, maxX - w)),
        y: Math.min(maxY - h, above),
        placed: "above" as const,
      };
    }
    return undefined;
  };

  let chosen:
    | {
        x: number;
        y: number;
        placed: "right" | "left" | "below" | "above" | "clamped";
      }
    | undefined;
  if (placement === "below") {
    chosen = tryVertical() ?? trySide();
  } else if (placement === "auto") {
    const wideAnchor = anchor.w > usableW * 0.45 && anchor.h > 0;
    chosen = wideAnchor
      ? (tryVertical() ?? trySide())
      : (trySide() ?? tryVertical());
  } else {
    chosen = trySide();
  }

  if (!chosen) {
    const right = anchor.x + anchor.w + 3;
    const rawX = right + w <= maxX ? right : anchor.x - w - 3;
    chosen = {
      x: Math.max(minX, Math.min(rawX, maxX - w)),
      y: Math.max(minY, Math.min(anchor.y, maxY - h)),
      placed: "clamped",
    };
  }

  return {
    rect: { x: chosen.x, y: chosen.y, w, h },
    pitch,
    headerHeight,
    dividerHeight,
    placed: chosen.placed,
  };
}

export function itemActionLayout(
  width: number,
  height: number,
  anchor: Rect,
  count: number,
) {
  const { rect, pitch } = contextMenuLayout({
    width,
    height,
    anchor,
    count,
    placement: "side",
  });
  return { rect, pitch };
}

export interface DrawItemActionsOptions {
  id?: string;
  anchor: Rect;
  pending?: boolean;
  entries: ItemAction[];
  close: () => void;
  /** Scene actions own the selection after the menu closes. */
  keepSelection?: boolean;
  title?: string;
  subtitle?: string;
  touch?: boolean;
  bounds?: Rect;
  placement?: ContextMenuPlacement;
  maxWidth?: number;
  returnFocus?: string;
  returnKeyboard?: boolean;
}

/** Compact menu for inventory, windows, and scene targets. Hosts reproject available intents on each paint. */
export function drawItemActions(ui: CanvasUI, options: DrawItemActionsOptions) {
  // A world target has no parent window. Keep the active skin for nested menus.
  return withSkin(wornSkin() ?? ui.looks?.own, () =>
    paintItemActions(ui, options),
  );
}

function paintItemActions(ui: CanvasUI, options: DrawItemActionsOptions) {
  const { entries, pending, close } = options;
  const dismiss = () => {
    ui.releaseActionMenu?.();
    if (options.returnFocus !== undefined && !ui.hasDialog?.()) {
      ui.focus = options.returnFocus;
      if (options.returnKeyboard !== undefined)
        ui.keyboard = options.returnKeyboard;
    }
    close();
  };
  if (!entries.length) return dismiss();
  const touch = options.touch ?? ui.pointerType === "touch";
  const dividers = entries.reduce(
    (sum, entry, index) => sum + (index > 0 && entry.dividerBefore ? 1 : 0),
    0,
  );
  const extraHeight = entries.reduce(
    (sum, entry) => sum + (entry.reason ? 16 : 0),
    0,
  );
  const {
    rect: r,
    pitch,
    headerHeight,
    dividerHeight,
  } = contextMenuLayout({
    width: ui.width,
    height: ui.height,
    anchor: options.anchor,
    count: entries.length,
    bounds: options.bounds,
    touch,
    title: options.title,
    subtitle: options.subtitle,
    dividers,
    extraHeight,
    placement: options.placement ?? (options.title || touch ? "auto" : "side"),
    maxWidth: options.maxWidth,
  });
  popupPanel(ui, r);
  if (headerHeight > 0 && options.title) {
    drawText(ui, options.title, r.x + 14, r.y + 10, {
      name: true,
      size: 16,
      width: r.w - 28,
    });
    if (options.subtitle)
      drawText(ui, options.subtitle, r.x + 14, r.y + 30, {
        size: 13,
        color: palette.muted,
        width: r.w - 28,
      });
    rule(ui, r.x + 10, r.y + headerHeight + 2, r.w - 20);
  }
  ui.hits.push({
    id: options.id ?? "item-menu-surface",
    label: options.title ? `${options.title} actions` : "Actions",
    rect: r,
    disabled: true,
  });
  const start = ui.hits.length;
  // Labels share a column when any row has a mark or an icon in front.
  const lead = entries.some((e) => e.icon || e.checked || e.selected);
  let cursorY = r.y + 4 + headerHeight;
  entries.forEach((entry, i) => {
    if (i > 0 && entry.dividerBefore) {
      rule(ui, r.x + 10, cursorY + dividerHeight / 2 - 0.5, r.w - 20);
      cursorY += dividerHeight;
    }
    const rowH = pitch + (entry.reason ? 16 : 0);
    const rect = { x: r.x + 4, y: cursorY, w: r.w - 8, h: rowH };
    cursorY += rowH;
    const disabled = !!pending || !!entry.disabled;
    const keyboardFocused = !disabled && ui.keyboard && ui.focus === entry.id;
    const active =
      !disabled && (ui.keyboard ? ui.focus : ui.hover) === entry.id;
    const accent = entry.danger ? palette.red : palette.blue;
    if (active) {
      plate(
        ui,
        { ...rect, y: rect.y + 1, h: rect.h - 2 },
        { hovered: true, tone: accent },
      );
      ui.ctx.fillStyle = accent;
      ui.ctx.fillRect(rect.x + 1, rect.y + 7, 2, Math.max(0, rect.h - 14));
    }
    if (keyboardFocused)
      drawGlassFocusRing(ui, rect, {
        modality: ui.inputModality === "gamepad" ? "gamepad" : "keyboard",
        tone: accent,
        inset: 1,
      });
    const size = Math.min(touch ? 17 : 15, Math.max(10, pitch - 5));
    const ink = disabled
      ? uiTheme.colors.textMuted
      : entry.danger
        ? palette.red
        : palette.text;
    const mark = entry.checked || entry.selected ? "check" : entry.icon;
    if (mark)
      drawIcon(
        ui,
        { x: rect.x + 9, y: rect.y + pitch / 2 - 8, w: 16, h: 16 },
        mark,
        { color: disabled || entry.danger ? ink : palette.blue },
      );
    const x = rect.x + (lead ? 34 : 12);
    const hint = entry.hint
      ? fitText(ui, entry.hint, Math.min(64, rect.w * 0.3), 12)
      : "";
    const hintW = hint ? textWidth(ui, hint, 12) + 8 : 0;
    const labelWidth = Math.max(0, rect.x + rect.w - 10 - hintW - x);
    if (options.title || entry.object !== undefined)
      drawActionText(ui, entry, x, rect.y + (pitch - size) / 2, {
        heading: options.title,
        size,
        quietSize: Math.max(11, size - 2),
        color: ink,
        quietColor: disabled
          ? uiTheme.colors.textMuted
          : entry.danger
            ? palette.red
            : uiTheme.colors.textSecondary,
        width: labelWidth,
      });
    else
      drawText(ui, entry.label, x, rect.y + (pitch - size) / 2, {
        size,
        color: ink,
        width: labelWidth,
      });
    if (hint)
      drawText(ui, hint, rect.x + rect.w - 10, rect.y + (pitch - 12) / 2, {
        size: 12,
        color: palette.muted,
        align: "right",
      });
    if (entry.reason)
      drawText(ui, entry.reason, x, rect.y + pitch - 3, {
        size: 12,
        color: palette.gold,
        width: Math.max(0, rect.x + rect.w - 10 - x),
      });
    const spoken = actionSpoken(entry);
    ui.hits.push({
      id: entry.id,
      label: spoken,
      a11y: {
        role: "option",
        label: spoken,
        description: entry.reason,
        selected: entry.selected,
        checked: entry.checked,
        disabled,
        position: { index: i, total: entries.length },
      },
      rect,
      disabled,
      action: disabled
        ? undefined
        : () => {
            if (options.keepSelection) ui.releaseActionMenu();
            else dismiss();
            entry.action();
          },
    });
  });
  ui.captureActionMenu(r, start, dismiss);
}

export interface ContextMenuOpenRequest {
  readonly id?: string;
  readonly anchor: Rect;
  /** Optional hit id whose current rect is tracked across repaints (cancels if vanished). */
  readonly anchorId?: string;
  readonly triggerId?: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly entries:
    readonly ItemAction[] | (() => readonly ItemAction[] | undefined);
  readonly pending?: boolean | (() => boolean);
  readonly touch?: boolean;
  readonly bounds?: Rect;
  readonly placement?: ContextMenuPlacement;
  readonly maxWidth?: number;
  readonly keepSelection?: boolean;
  readonly revision?: string;
  readonly onClose?: () => void;
}

/** Stateful compact context menu controller with stale-revision and missing-anchor auto-dismissal. */
export function createContextMenu(ui: CanvasUI) {
  let state:
    | (ContextMenuOpenRequest & {
        returnFocus: string;
        returnKeyboard: boolean;
        openedByTouch: boolean;
      })
    | undefined;

  const close = () => {
    if (!state) return false;
    const prev = state;
    state = undefined;
    ui.releaseActionMenu?.();
    if (!ui.hasDialog?.()) {
      ui.focus = prev.returnFocus;
      ui.keyboard = prev.returnKeyboard;
    }
    prev.onClose?.();
    ui.invalidate();
    return true;
  };

  return {
    isOpen: () => !!state,
    open(request: ContextMenuOpenRequest) {
      if (state) {
        const prev = state;
        state = undefined;
        ui.releaseActionMenu();
        prev.onClose?.();
      }
      const returnFocus = request.triggerId ?? ui.focus;
      const returnKeyboard = ui.keyboard;
      state = {
        ...request,
        returnFocus,
        returnKeyboard,
        openedByTouch: request.touch ?? ui.pointerType === "touch",
      };
      ui.invalidate();
    },
    close,
    draw(options: { bounds?: Rect; revision?: string; touch?: boolean } = {}) {
      if (!state) return false;
      if (
        options.revision !== undefined &&
        state.revision !== undefined &&
        options.revision !== state.revision
      ) {
        close();
        return false;
      }
      let anchor = state.anchor;
      if (state.anchorId) {
        const tracked = ui.hits.find((h) => h.id === state!.anchorId);
        if (!tracked) {
          close();
          return false;
        }
        anchor = tracked.rect;
      }
      const resolved =
        typeof state.entries === "function" ? state.entries() : state.entries;
      if (!resolved || !resolved.length) {
        close();
        return false;
      }
      const active = state;
      const pending =
        typeof active.pending === "function"
          ? active.pending()
          : !!active.pending;
      drawItemActions(ui, {
        id: active.id ?? "context-menu-surface",
        anchor,
        entries: [...resolved],
        pending,
        title: active.title,
        subtitle: active.subtitle,
        touch: options.touch ?? active.touch ?? active.openedByTouch,
        bounds: options.bounds ?? active.bounds,
        placement: active.placement ?? "auto",
        maxWidth: active.maxWidth,
        keepSelection: active.keepSelection,
        returnFocus: active.returnFocus,
        returnKeyboard: active.returnKeyboard,
        close: () => {
          if (state === active) {
            state = undefined;
            active.onClose?.();
          }
        },
      });
      return true;
    },
  };
}
