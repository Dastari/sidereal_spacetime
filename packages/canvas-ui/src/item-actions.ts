import { drawGlassFocusRing } from "./glass-focus";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

export interface ItemAction {
  id: string;
  label: string;
  action: () => void;
  disabled?: boolean;
  danger?: boolean;
  selected?: boolean;
  checked?: boolean;
  hint?: string;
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
  const headerHeight = title ? (subtitle ? 42 : 26) : 0;
  const dividerHeight = dividers > 0 ? 7 : 0;
  const reserved = 8 + headerHeight + dividers * dividerHeight;
  const targetPitch = touch ? 44 : 29;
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
    placement: options.placement ?? (options.title || touch ? "auto" : "side"),
    maxWidth: options.maxWidth,
  });
  const c = ui.ctx;
  ui.panels.push(r);
  c.fillStyle = palette.well;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.strokeStyle = palette.line;
  c.lineWidth = 1;
  c.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
  if (headerHeight > 0 && options.title) {
    c.fillStyle = palette.blue;
    c.fillRect(r.x + 1, r.y + 1, r.w - 2, 1);
    ui.text(options.title, r.x + 10, r.y + 6, 13, palette.text, r.w - 20);
    if (options.subtitle) {
      ui.text(
        options.subtitle,
        r.x + 10,
        r.y + 22,
        11,
        palette.muted,
        r.w - 20,
      );
    }
    c.strokeStyle = palette.line;
    c.beginPath();
    c.moveTo(r.x + 4, r.y + headerHeight + 2.5);
    c.lineTo(r.x + r.w - 4, r.y + headerHeight + 2.5);
    c.stroke();
  }
  ui.hits.push({
    id: options.id ?? "item-menu-surface",
    label: options.title ? `${options.title} actions` : "Actions",
    rect: r,
    disabled: true,
  });
  const start = ui.hits.length;
  let cursorY = r.y + 4 + headerHeight;
  entries.forEach((entry, i) => {
    if (i > 0 && entry.dividerBefore) {
      const lineY = cursorY + Math.floor(dividerHeight / 2) + 0.5;
      c.strokeStyle = palette.line;
      c.beginPath();
      c.moveTo(r.x + 6, lineY);
      c.lineTo(r.x + r.w - 6, lineY);
      c.stroke();
      cursorY += dividerHeight;
    }
    const rect = { x: r.x + 4, y: cursorY, w: r.w - 8, h: pitch };
    cursorY += pitch;
    const disabled = !!pending || !!entry.disabled;
    const keyboardFocused = !disabled && ui.keyboard && ui.focus === entry.id;
    const active =
      !disabled && (ui.keyboard ? ui.focus : ui.hover) === entry.id;
    if (active) {
      c.fillStyle = palette.line;
      c.fillRect(rect.x, rect.y, rect.w, rect.h);
      c.fillStyle = entry.danger ? palette.red : palette.blue;
      c.fillRect(rect.x, rect.y, 2, rect.h);
    }
    if (keyboardFocused) {
      drawGlassFocusRing(ui, rect, {
        modality: ui.inputModality === "gamepad" ? "gamepad" : "keyboard",
        tone: entry.danger ? palette.red : palette.blue,
        inset: 1,
      });
    }
    const size = Math.min(touch ? 16 : 15, Math.max(10, pitch - 5));
    const hasMark = entry.checked || entry.selected;
    const prefix = hasMark ? "✓ " : "";
    const hintW = entry.hint ? Math.min(56, Math.floor(rect.w * 0.3)) : 0;
    ui.text(
      prefix + entry.label,
      rect.x + 9,
      rect.y + Math.floor((pitch - size) / 2),
      size,
      disabled ? palette.muted : entry.danger ? palette.red : palette.text,
      Math.max(0, rect.w - 18 - (hintW ? hintW + 6 : 0)),
    );
    if (entry.hint && hintW > 8) {
      c.save();
      c.textAlign = "right";
      ui.text(
        entry.hint,
        rect.x + rect.w - 9,
        rect.y + Math.floor((pitch - 11) / 2),
        11,
        palette.muted,
        hintW,
      );
      c.restore();
    }
    ui.hits.push({
      id: entry.id,
      label: entry.label,
      a11y: {
        role: "option",
        label: entry.label,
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
