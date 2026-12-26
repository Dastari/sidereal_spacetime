/**
 * Reusable canvas window manager composing `WindowStack`, `CanvasUI.windowFrame`,
 * `drawTabs`, `createContextMenu`, and `CanvasUI.openDialog`.
 *
 * Provides deterministic z-order and click-to-focus on desktop, accessible
 * tab-bar window switching and touch-sized targets on narrow/touch viewports,
 * clipped per-window scrolling, safe input capture, and consistent Escape /
 * dismissal priority (dialog -> context menu -> topmost closable window).
 */
import { createContextMenu, type ContextMenuOpenRequest } from "./item-actions";
import { drawTabs, type TabsProps } from "./kit/overlays/tabs";
import { createDesktop, scrollWindow } from "./kit/overlays/window-desktop";
import type { PlacementStore } from "./kit/overlays/window-geometry";
import { contains, type Rect } from "./layout";
import { drawIcon, type KitIcon } from "./kit/overlays/parts";
import { type CanvasDialogOptions, type CanvasUI } from "./toolkit";
import { WindowStack, type FloatingWindow } from "./windows";

export interface ManagedContextMenuRequest extends ContextMenuOpenRequest {
  /** Owning window id; closing or removing that window auto-dismisses the menu. */
  readonly windowId?: string;
}

export interface ManagedWindowHeaderAction {
  readonly id: string;
  readonly label: string;
  readonly compactLabel?: string;
  /** Free layout only: draw an icon and show the label as a tooltip. */
  readonly icon?: KitIcon;
  readonly disabled?: boolean;
  readonly onActivate: (anchor: Rect) => void;
}

export interface ManagedWindowRenderContext {
  readonly ui: CanvasUI;
  readonly window: FloatingWindow;
  readonly rect: Rect;
  readonly viewport: Rect;
  readonly content: Rect;
  readonly focused: boolean;
  readonly compact: boolean;
  readonly touch: boolean;
  readonly openContextMenu: (request: ManagedContextMenuRequest) => void;
  readonly openDialog: (options: CanvasDialogOptions) => void;
}

export interface ManagedWindowSpec {
  readonly id: string;
  readonly title: string;
  readonly compactTitle?: string;
  readonly rect: Rect;
  readonly minimumWidth?: number;
  readonly closable?: boolean;
  readonly closeDisabled?: boolean;
  readonly draggable?: boolean;
  readonly headerAction?: ManagedWindowHeaderAction;
  /** Closing asks first. A text replaces the usual question. */
  readonly unsaved?: boolean | string;
  /** Work is running, with a 0..1 share when it is known. Closing asks first. */
  readonly busy?: boolean | number;
  readonly icon?: KitIcon;
  readonly minimumHeight?: number;
  readonly minimizable?: boolean;
  readonly maximizable?: boolean;
  readonly resizable?: boolean;
  /** Can shrink to a small window that stays on top, at this size. */
  readonly pip?: boolean | { readonly w: number; readonly h: number };
  readonly headerActions?: readonly ManagedWindowHeaderAction[];
  readonly tabs?: TabsProps;
  readonly status?: {
    readonly tone: "primary" | "success" | "warning" | "danger";
    readonly label: string;
  };
  readonly onClose?: () => void;
  readonly onFocus?: () => void;
  /** Render window contents; return total content height to enable clipping & scrollbars. */
  readonly draw: (ctx: ManagedWindowRenderContext) => number | void;
}

export interface WindowManagerOptions {
  readonly stack?: WindowStack;
  /** Where positions are remembered between visits. */
  readonly placements?: PlacementStore;
  /** Id of the dock that minimised windows move to. */
  readonly dockId?: string;
  /** Viewport width below which multiple windows switch to a compact tab switcher. */
  readonly compactBreakpoint?: number;
  readonly onFocusChange?: (windowId: string | undefined) => void;
}

export interface WindowManagerDrawOptions {
  readonly bounds?: Rect;
  readonly touch?: boolean;
  readonly compactBreakpoint?: number;
  readonly revision?: string;
}

export function createWindowManager(
  ui: CanvasUI,
  options: WindowManagerOptions = {},
) {
  const stack = options.stack ?? new WindowStack();
  const menu = createContextMenu(ui);
  const windowHits = new Map<string, Set<string>>();
  const lastFocusByWindow = new Map<string, string>();
  const renderedRects = new Map<string, Rect>();
  let menuWindowId: string | undefined;
  let lastSpecs = new Map<string, ManagedWindowSpec>();
  let lastBounds: Rect | undefined;

  const topWindow = () => desktop.top();

  const notifyTop = (prevTop: string | undefined) => {
    const nextTop = topWindow()?.id;
    if (nextTop !== prevTop) {
      options.onFocusChange?.(nextTop);
      if (nextTop) lastSpecs.get(nextTop)?.onFocus?.();
    }
  };

  const isTop = (id: string) => topWindow()?.id === id;

  const closeContextMenu = () => {
    menuWindowId = undefined;
    return menu.close();
  };

  const openContextMenu = (request: ManagedContextMenuRequest) => {
    if (ui.hasDialog?.()) return;
    menuWindowId = request.windowId;
    menu.open({
      ...request,
      onClose: () => {
        menuWindowId = undefined;
        request.onClose?.();
      },
    });
  };

  const openDialog = (dialogOptions: CanvasDialogOptions) => {
    closeContextMenu();
    ui.openDialog?.(dialogOptions);
  };

  const focus = (id: string) => {
    if (!stack.has(id)) return false;
    const prevTop = topWindow()?.id;
    if (menuWindowId && menuWindowId !== id) closeContextMenu();
    desktop.reveal(id);
    stack.focus(id);
    if (ui.keyboard && prevTop !== id) {
      const remembered = lastFocusByWindow.get(id);
      if (remembered) ui.focus = remembered;
    }
    notifyTop(prevTop);
    ui.invalidate();
    return true;
  };

  const close = (id: string, force = false): boolean => {
    const spec = lastSpecs.get(id);
    if (!force && spec && (spec.closable === false || spec.closeDisabled)) {
      return false;
    }
    if (!stack.has(id)) return false;
    if (!force && spec && (spec.unsaved || spec.busy)) {
      // Escape can ask for this again while the question is already open.
      if (!ui.hasDialog?.())
        openDialog({
          title: `Close ${spec.title}?`,
          message:
            typeof spec.unsaved === "string"
              ? spec.unsaved
              : spec.unsaved
                ? "Changes you have not saved will be lost."
                : "Work in this window is still running.",
          tone: "warning",
          acceptVariant: "danger",
          acceptLabel: spec.unsaved ? "Discard and close" : "Close anyway",
          cancelLabel: "Keep open",
          onAccept: () => close(id, true),
        });
      return false;
    }
    const prevTop = topWindow()?.id;
    if (menuWindowId === id) closeContextMenu();
    const ownedHits = windowHits.get(id);
    const hadFocus = !!ui.focus && !!ownedHits?.has(ui.focus);
    stack.close(id);
    desktop.forget(id);
    windowHits.delete(id);
    lastFocusByWindow.delete(id);
    renderedRects.delete(id);
    spec?.onClose?.();
    const nextTop = topWindow();
    if (hadFocus) {
      if (nextTop && ui.keyboard) {
        ui.focus = lastFocusByWindow.get(nextTop.id) ?? `${nextTop.id}-close`;
      } else {
        ui.focus = "";
        ui.keyboard = false;
      }
    }
    notifyTop(prevTop);
    ui.invalidate();
    return true;
  };

  const open = (id: string, rect: Rect, minimumWidth?: number) => {
    const prevTop = topWindow()?.id;
    desktop.reveal(id);
    stack.open(id, { ...rect }, minimumWidth);
    notifyTop(prevTop);
    ui.invalidate();
  };

  const toggle = (id: string, rect: Rect, minimumWidth?: number) => {
    if (stack.has(id)) {
      close(id);
      return false;
    }
    open(id, rect, minimumWidth);
    return true;
  };

  const cycle = (step: 1 | -1 = 1) => {
    if (stack.windows.length < 2) return topWindow()?.id;
    const shown = desktop.cycleOrder();
    const next = step > 0 ? shown[0] : shown.at(-2);
    if (next) focus(next.id);
    return topWindow()?.id;
  };

  const closeTop = () => {
    if (ui.hasDialog?.()) {
      ui.closeDialog?.("dismiss");
      return true;
    }
    if (menu.isOpen()) {
      closeContextMenu();
      return true;
    }
    for (let i = stack.windows.length - 1; i >= 0; i--) {
      const candidate = stack.windows[i];
      if (desktop.isMinimised(candidate.id)) continue;
      const spec = lastSpecs.get(candidate.id);
      if (spec && (spec.closable === false || spec.closeDisabled)) continue;
      return close(candidate.id);
    }
    return false;
  };

  const scroll = (delta: number, x?: number, y?: number) => {
    if (ui.hasDialog?.() || menu.isOpen() || ui.hasActionMenu?.()) {
      return true;
    }
    let target: FloatingWindow | undefined;
    if (x !== undefined && y !== undefined) {
      for (let i = stack.windows.length - 1; i >= 0; i--) {
        const win = stack.windows[i];
        if (!renderedRects.has(win.id)) continue;
        const rect = renderedRects.get(win.id) ?? win.rect;
        if (contains(rect, x, y)) {
          target = win;
          break;
        }
      }
    } else {
      target = topWindow();
    }
    if (!target) return false;
    if (target.limit <= 0) return true;
    target.scroll = Math.max(0, Math.min(target.limit, target.scroll + delta));
    ui.invalidate();
    return true;
  };

  const desktop = createDesktop({
    ui,
    stack,
    placements: options.placements,
    dockId: options.dockId,
    spec: (id) => lastSpecs.get(id),
    focus,
    close: (id) => close(id),
    topChanged: (run) => {
      const previous = topWindow()?.id;
      run();
      notifyTop(previous);
    },
  });

  const draw = (
    specs: readonly ManagedWindowSpec[],
    drawOptions: WindowManagerDrawOptions = {},
  ) => {
    const specMap = new Map(specs.map((spec) => [spec.id, spec]));
    lastSpecs = specMap;
    const bounds = drawOptions.bounds ?? {
      x: 0,
      y: 0,
      w: ui.width,
      h: ui.height,
    };
    lastBounds = bounds;
    const touch = drawOptions.touch ?? ui.pointerType === "touch";
    const compactBreakpoint =
      drawOptions.compactBreakpoint ?? options.compactBreakpoint ?? 540;
    const compact = bounds.w < compactBreakpoint || bounds.h < 340;
    const openSpecs = stack.windows.filter(
      (win) => specMap.has(win.id) && !desktop.isMinimised(win.id),
    );
    if (menuWindowId && !openSpecs.some((win) => win.id === menuWindowId)) {
      closeContextMenu();
    }
    renderedRects.clear();
    if (!openSpecs.length) {
      desktop.layout(bounds);
      desktop.drawFeedback();
      menu.draw({ bounds, revision: drawOptions.revision, touch });
      return false;
    }

    const ordered = desktop.layout(bounds).filter((win) => specMap.has(win.id));

    let workspace = bounds;
    // A dock already lists the windows, so the phone tabs would repeat it.
    if (compact && openSpecs.length > 1 && !options.dockId) {
      const tabH = touch ? 44 : 38;
      const tabRect: Rect = {
        x: bounds.x + 6,
        y: bounds.y + 4,
        w: Math.max(0, bounds.w - 12),
        h: tabH,
      };
      const topId = openSpecs[openSpecs.length - 1].id;
      drawTabs(ui, "wm-tab", tabRect, {
        items: openSpecs.map((win) => {
          const spec = specMap.get(win.id)!;
          return {
            id: win.id,
            label: spec.compactTitle ?? spec.title,
            icon: spec.icon,
          };
        }),
        value: topId,
        change: focus,
      });
      workspace = {
        x: bounds.x,
        y: bounds.y + tabH + 8,
        w: bounds.w,
        h: Math.max(0, bounds.h - tabH - 8),
      };
    }

    const toRender = compact ? [openSpecs[openSpecs.length - 1]] : ordered;
    const topId = !compact
      ? topWindow()?.id
      : openSpecs[openSpecs.length - 1].id;

    const context = (
      win: FloatingWindow,
      r: Rect,
      viewport: Rect,
      content: Rect,
      focused: boolean,
      narrow = compact,
    ): ManagedWindowRenderContext => ({
      ui,
      window: win,
      rect: r,
      viewport,
      content,
      focused,
      compact: narrow,
      touch,
      openContextMenu: (request) =>
        openContextMenu({
          windowId: win.id,
          bounds: drawOptions.bounds ?? lastBounds,
          touch: request.touch ?? touch,
          ...request,
        }),
      openDialog: (dialogOptions) =>
        openDialog({
          touch: dialogOptions.touch ?? touch,
          ...dialogOptions,
        }),
    });
    const own = (win: FloatingWindow, firstHit: number) => {
      const owned = new Set<string>();
      for (let i = firstHit; i < ui.hits.length; i++) {
        const hit = ui.hits[i];
        owned.add(hit.id);
        if (hit.id === ui.focus) lastFocusByWindow.set(win.id, hit.id);
        const prevPress = hit.press;
        hit.press = () => {
          if (!isTop(win.id)) focus(win.id);
          // A scroll area keeps its touch panning on the hit itself.
          prevPress?.call(hit);
        };
      }
      windowHits.set(win.id, owned);
    };

    if (ui.screen) {
      const win = openSpecs.at(-1)!,
        spec = specMap.get(win.id)!,
        firstHit = ui.hits.length;
      win.rect = { ...bounds };
      renderedRects.set(win.id, win.rect);
      const viewport = ui.screen.frame({
        id: win.id,
        title: spec.title,
        icon:
          spec.icon && ((ui, r, color) => drawIcon(ui, r, spec.icon!, color)),
        close: spec.closable === false ? undefined : () => void close(win.id),
        closeDisabled: spec.closeDisabled,
      });
      if (spec.tabs) {
        const h = touch ? 44 : 38;
        drawTabs(ui, `${win.id}-tabs`, { ...viewport, h }, spec.tabs);
        viewport.y += h + 8;
        viewport.h = Math.max(1, viewport.h - h - 8);
      }
      scrollWindow(
        ui,
        win,
        viewport,
        (content) =>
          spec.draw(context(win, win.rect, viewport, content, true, false)) ||
          0,
      );
      own(win, firstHit);
      menu.draw({ bounds, revision: drawOptions.revision, touch });
      return true;
    }

    for (const win of toRender) {
      const spec = specMap.get(win.id)!;
      const r: Rect = compact
        ? {
            x: workspace.x + 6,
            y: workspace.y + 4,
            w: Math.max(1, workspace.w - 12),
            h: Math.max(1, workspace.h - 8),
          }
        : win.rect;
      renderedRects.set(win.id, r);
      const focused = win.id === topId;
      const firstHit = ui.hits.length;
      win.rect = r;
      desktop.drawWindow(
        win,
        spec,
        focused,
        { compact, touch: touch || compact },
        (viewport, content) =>
          spec.draw(context(win, r, viewport, content, focused)) || 0,
      );
      own(win, firstHit);
    }

    desktop.drawFeedback();
    menu.draw({
      bounds: drawOptions.bounds ?? lastBounds,
      revision: drawOptions.revision,
      touch,
    });
    return true;
  };

  return {
    stack,
    /** Placement commands and dock entries. */
    desktop,
    get windows() {
      return stack.windows;
    },
    top: topWindow,
    isOpen: (id?: string) => (id ? stack.has(id) : stack.windows.length > 0),
    isFocused: isTop,
    hasContextMenu: () => menu.isOpen(),
    hasDialog: () => !!ui.hasDialog?.(),
    open,
    close,
    toggle,
    focus,
    cycle,
    closeTop,
    openContextMenu,
    closeContextMenu,
    openDialog,
    closeDialog: () => ui.closeDialog?.("dismiss") ?? false,
    scroll,
    draw,
    dispose() {
      closeContextMenu();
      desktop.dispose();
      for (const win of [...stack.windows]) stack.close(win.id);
      windowHits.clear();
      lastFocusByWindow.clear();
      renderedRects.clear();
    },
  };
}
