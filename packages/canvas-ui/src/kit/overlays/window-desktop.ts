/** Free placement for the window manager: move, resize, snap, maximise, minimise
 * and picture in picture, with the matching title-bar controls. */
import type { ManagedWindowSpec } from "../../window-manager";
import type { FloatingWindow, WindowStack } from "../../windows";
import { contains, type Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { placements, placeWindow, workArea } from "../../work-area";
import {
  alpha,
  chamfer,
  clamp,
  colors,
  drawIcon,
  iconButton,
  interaction,
  type KitIcon,
  meter,
  moveFocus,
  press,
  plate,
  scrollView,
  textWidth,
} from "./parts";
import { drawContextMenu, type MenuEntry } from "./menu";
import { dropPreview } from "./panes";
import { placePopup, popupMotion, popupPanel } from "./place";
import { drawTabs } from "./tabs";
import { drawTooltip } from "./popover";
import {
  cascadeRect,
  edgeZone,
  fitRect,
  type PlacementStore,
  type SavedPlacement,
  resizeRect,
  SNAP_LAYOUTS,
  type SnapZone,
  snapZoneLabels,
  tileRects,
  type WindowArrangement,
  type WindowEdge,
  zoneRect,
} from "./window-geometry";

export interface WindowPlace {
  /** Where the window floats, also while it is snapped or minimised. The drawn
   * rectangle is this one fitted to the workspace, so a small viewport does not
   * lose the chosen position. */
  free: Rect;
  zone?: SnapZone;
  /** Set by tiling: a fixed share of the workspace that follows its size. */
  share?: Rect;
  minimised?: boolean;
  corner?: "ne" | "nw" | "se" | "sw";
  /** Nobody has moved it: it stands where the screen has room for it now. */
  auto?: boolean;
}
export interface DockItem {
  readonly id: string;
  readonly title: string;
  readonly icon?: KitIcon;
  readonly active: boolean;
  readonly minimised: boolean;
  readonly pinned: boolean;
  readonly busy: boolean;
  readonly unsaved: boolean;
  readonly status?: { readonly tone: string; readonly label: string };
}
interface Host {
  readonly ui: CanvasUI;
  readonly stack: WindowStack;
  readonly placements?: PlacementStore;
  /** Controls named `<prefix>-<window id>` that minimised windows fly to. */
  readonly dockId?: string;
  readonly spec: (id: string) => ManagedWindowSpec | undefined;
  readonly focus: (id: string) => boolean;
  readonly close: (id: string) => boolean;
  readonly topChanged: (run: () => void) => void;
}

const HEAD = 43;
const RESTORED = { w: 420, h: 320 };

/** Scroll a window's content, with the offset and limit kept on the window. */
export function scrollWindow(
  ui: CanvasUI,
  win: FloatingWindow,
  viewport: Rect,
  draw: (content: Rect) => number,
) {
  // Bound to the window, so an event between two paints is not lost.
  const scroll = {
    get offset() {
      return win.scroll;
    },
    set offset(value) {
      win.scroll = value;
    },
    get limit() {
      return win.limit;
    },
    set limit(value) {
      win.limit = value;
    },
  };
  scrollView(ui, win.id, viewport, scroll, draw);
}

export function createDesktop(host: Host) {
  const { ui, stack } = host;
  const places = new Map<string, WindowPlace>();
  /** Positions of closed windows, for reopening in the same place. */
  const remembered = new Map<string, SavedPlacement>();
  let opened = 0;
  let area: Rect = { x: 0, y: 0, w: 1, h: 1 };
  let grab: { id: string; rect: Rect; x: number; y: number } | undefined;
  let landing: SnapZone | undefined;
  let moving = "";
  let picker = "";
  let flights: { from: Rect; to: Rect; at: number }[] = [];
  let lastTitle = { id: "", at: -1e9 };

  const store = () =>
    host.placements ?? (workArea(ui) ? placements() : undefined);
  const place = (win: FloatingWindow): WindowPlace => {
    let p = places.get(win.id);
    if (!p) {
      const saved = store()?.read(win.id) ?? remembered.get(win.id);
      const size = win.preferredSize ?? win.rect;
      const asked = win.rect.x || win.rect.y ? { ...win.rect } : undefined;
      p = {
        free: saved?.rect ?? asked ?? cascadeRect(size, area, opened),
        zone: saved?.zone,
        auto: !saved,
      };
      opened++;
      places.set(win.id, p);
    }
    return p;
  };
  const save = (id: string) => {
    const p = places.get(id);
    if (p && (!p.auto || p.zone))
      store()?.write(id, { rect: p.free, zone: p.zone });
  };
  const shown = () => stack.windows.filter((w) => !places.get(w.id)?.minimised);
  const top = () =>
    shown()
      .filter((w) => !places.get(w.id)?.corner)
      .at(-1);
  const minimum = (win: FloatingWindow) => ({
    w: host.spec(win.id)?.minimumWidth ?? win.minimumWidth ?? 220,
    h: host.spec(win.id)?.minimumHeight ?? 140,
  });
  const resolve = (win: FloatingWindow): Rect => {
    const p = place(win);
    if (p.corner) {
      const pip = host.spec(win.id)?.pip;
      const size = typeof pip === "object" ? pip : { w: 260, h: 170 };
      const w = Math.min(size.w, area.w - 16),
        h = Math.min(size.h, area.h - 16);
      return {
        x: p.corner.includes("e") ? area.x + area.w - w - 8 : area.x + 8,
        y: p.corner.includes("s") ? area.y + area.h - h - 8 : area.y + 8,
        w,
        h,
      };
    }
    if (p.zone) return zoneRect(p.zone, area);
    if (p.share)
      return {
        x: Math.round(area.x + p.share.x * area.w),
        y: Math.round(area.y + p.share.y * area.h),
        w: Math.round(p.share.w * area.w),
        h: Math.round(p.share.h * area.h),
      };
    const work = p.auto ? workArea(ui) : undefined;
    if (work && spreads())
      return placeWindow(work, {
        ...{ w: p.free.w, h: p.free.h },
        side: host.spec(win.id)?.middle ? undefined : "right",
        least: Math.min(p.free.w, minimum(win).w),
      });
    return fitRect(p.free, area);
  };
  /** The whole screen is its room, not a part of it. */
  const spreads = () =>
    area.x === 0 && area.y === 0 && area.w >= ui.width && area.h >= ui.height;
  const dockRect = (id: string) =>
    ui.hits.find((h) => h.id === `${host.dockId}-${id}`)?.rect;
  const fly = (from: Rect, to: Rect | undefined) => {
    if (to && !ui.still()) flights.push({ from, to, at: performance.now() });
  };

  const api = {
    place: (id: string) => places.get(id),
    top,
    isMinimised: (id: string) => !!places.get(id)?.minimised,
    minimise(id: string) {
      const win = stack.get(id);
      if (!win) return false;
      const p = place(win);
      if (p.minimised) return false;
      host.topChanged(() => {
        p.minimised = true;
        fly(win.rect, dockRect(id));
        // It must not be the window Escape or Tab finds next.
        stack.windows.splice(stack.windows.indexOf(win), 1);
        stack.windows.unshift(win);
      });
      // Its own buttons are gone, so the keyboard continues at the dock.
      if (ui.keyboard && host.dockId) ui.focus = `${host.dockId}-${id}`;
      ui.invalidate();
      return true;
    },
    restore(id: string) {
      const win = stack.get(id);
      if (!win) return false;
      const p = place(win);
      if (p.minimised) {
        const from = dockRect(id);
        if (from) fly(from, resolve(win));
      } else if (p.corner) p.corner = undefined;
      else p.zone = p.share = undefined;
      save(id);
      return host.focus(id);
    },
    snap(id: string, zone: SnapZone | undefined) {
      const win = stack.get(id);
      if (!win) return false;
      const p = place(win);
      p.zone = zone;
      p.share = p.corner = undefined;
      save(id);
      ui.invalidate();
      return top()?.id === id || host.focus(id);
    },
    toggleMaximise: (id: string) =>
      api.snap(id, places.get(id)?.zone === "full" ? undefined : "full"),
    /** Small, always on top, in a corner of the workspace. */
    pin(id: string, on = !places.get(id)?.corner) {
      const win = stack.get(id);
      if (!win) return false;
      const p = place(win);
      host.topChanged(() => {
        p.corner = on ? "se" : undefined;
        p.minimised = false;
      });
      ui.invalidate();
      return true;
    },
    /** Share the workspace between the visible windows, frontmost first. */
    arrange(arrangement: WindowArrangement | "cascade") {
      const list = shown().filter((w) => !places.get(w.id)?.corner);
      if (arrangement === "cascade")
        list.forEach((win, i) => {
          const p = place(win);
          p.zone = p.share = undefined;
          p.auto = false;
          p.free = cascadeRect(p.free, area, i);
          save(win.id);
        });
      else {
        const rects = tileRects(list.length, area, arrangement);
        [...list].reverse().forEach((win, i) => {
          const p = place(win);
          p.zone = undefined;
          p.share = {
            x: (rects[i].x - area.x) / area.w,
            y: (rects[i].y - area.y) / area.h,
            w: rects[i].w / area.w,
            h: rects[i].h / area.h,
          };
        });
      }
      ui.invalidate();
    },
    forget(id: string) {
      const p = places.get(id);
      if (p && (!p.auto || p.zone))
        remembered.set(id, { rect: p.free, zone: p.zone });
      places.delete(id);
    },
    dispose() {
      places.clear();
      remembered.clear();
      flights = [];
    },
    reveal(id: string) {
      const p = places.get(id);
      if (p) p.minimised = false;
    },
    cycleOrder: () =>
      shown().filter((w) => host.spec(w.id) && !places.get(w.id)?.corner),
    items(): DockItem[] {
      const front = top()?.id;
      // Opening order, so buttons do not jump about when focus changes.
      return [...places.keys()].flatMap((id) => {
        const win = stack.get(id),
          spec = host.spec(id),
          p = places.get(id)!;
        if (!win || !spec) return [];
        return [
          {
            id,
            title: spec.title,
            icon: spec.icon,
            active: id === front,
            minimised: !!p.minimised,
            pinned: !!p.corner,
            busy: !!spec.busy,
            unsaved: !!spec.unsaved,
            status: spec.status && {
              tone: colors[spec.status.tone],
              label: spec.status.label,
            },
          },
        ];
      });
    },
    /** A dock button: show, bring forward, or put away. */
    activate(id: string) {
      if (api.isMinimised(id)) return void api.restore(id);
      if (top()?.id === id) return void api.minimise(id);
      host.focus(id);
    },
    layout(bounds: Rect) {
      area = bounds;
      const work = workArea(ui);
      for (const win of stack.windows) {
        win.rect = resolve(win);
        if (work && !places.get(win.id)?.minimised) work.windows.push(win.rect);
      }
      const visible = shown();
      return [
        ...visible.filter((w) => !places.get(w.id)?.corner),
        ...visible.filter((w) => places.get(w.id)?.corner),
      ];
    },
    menu(id: string): MenuEntry[] {
      const win = stack.get(id),
        spec = host.spec(id);
      if (!win || !spec) return [];
      const p = place(win);
      const placed = !!(p.zone || p.share || p.corner || p.minimised);
      const fixed =
        spec.resizable === false ? "This window has a fixed size" : undefined;
      return [
        {
          id: "restore",
          label: "Restore",
          icon: "restore",
          disabled: !placed,
          action: () => api.restore(id),
        },
        {
          id: "minimise",
          label: "Minimise",
          icon: "minimise",
          disabled: p.minimised || spec.minimizable === false,
          action: () => api.minimise(id),
        },
        {
          id: "maximise",
          label: "Maximise",
          icon: "maximise",
          disabled: p.zone === "full" || spec.maximizable === false,
          disabledReason: fixed,
          action: () => api.snap(id, "full"),
        },
        {
          kind: "submenu",
          id: "snap",
          label: "Snap to",
          icon: "tile",
          disabledReason: fixed,
          entries: SNAP_LAYOUTS.flatMap((zones, i): MenuEntry[] => [
            ...(i ? [{ kind: "separator", id: `line-${i}` } as const] : []),
            ...zones.map((zone): MenuEntry => ({
              kind: "radio",
              id: zone,
              label: snapZoneLabels[zone],
              checked: p.zone === zone,
              change: () => api.snap(id, zone),
            })),
          ]),
        },
        ...(spec.pip
          ? [
              {
                kind: "check",
                id: "pip",
                label: "Keep on top, small",
                checked: !!p.corner,
                change: () => api.pin(id),
              } as const,
            ]
          : []),
        { kind: "separator", id: "line" },
        {
          id: "close",
          label: "Close",
          icon: "close",
          danger: true,
          disabled: spec.closable === false || spec.closeDisabled,
          action: () => host.close(id),
        },
      ];
    },
    drawWindow(
      win: FloatingWindow,
      spec: ManagedWindowSpec,
      focused: boolean,
      options: { compact: boolean; touch: boolean },
      body: (viewport: Rect, content: Rect) => number,
    ) {
      const { compact, touch } = options;
      const p = place(win);
      const pip = !!p.corner && !compact;
      const id = win.id;
      const r = win.rect;
      const maximised = p.zone === "full";
      const resizable = spec.resizable !== false && !compact && !pip;
      const closable = spec.closable !== false;
      const button = touch ? 44 : 28;
      const step = touch ? 44 : 30;
      const closeSpace = closable ? (touch ? 50 : 46) : 10;

      type Tool = {
        id: string;
        label: string;
        icon?: KitIcon;
        w: number;
        run: (anchor: Rect) => void;
        disabled?: boolean;
        keep: number;
      };
      const tools: Tool[] = [];
      const own = [
        ...(spec.headerAction ? [spec.headerAction] : []),
        ...(spec.headerActions ?? []),
      ];
      if (!pip) {
        for (const a of own)
          tools.push({
            id: a.id,
            label: a.label,
            icon: a.icon,
            w: a.icon
              ? step
              : textWidth(ui, a.compactLabel ?? a.label, 14) + 26,
            run: a.onActivate,
            disabled: a.disabled,
            keep: 2,
          });
        if (!compact && resizable && spec.maximizable !== false)
          tools.push({
            id: `${id}-layout`,
            label: "Snap layout",
            icon: "tile",
            w: step,
            run: () => {
              picker = picker === id ? "" : id;
              ui.invalidate();
            },
            keep: 1,
          });
        if (spec.minimizable !== false)
          tools.push({
            id: `${id}-minimise`,
            label: `Minimise ${spec.title}`,
            icon: "minimise",
            w: step,
            run: () => api.minimise(id),
            keep: 4,
          });
        if (!compact && resizable && spec.maximizable !== false)
          tools.push({
            id: `${id}-maximise`,
            label: maximised
              ? `Restore ${spec.title}`
              : `Maximise ${spec.title}`,
            icon: maximised ? "restore" : "maximise",
            w: step,
            run: () => api.toggleMaximise(id),
            keep: 3,
          });
      } else
        tools.push({
          id: `${id}-unpin`,
          label: `Restore ${spec.title}`,
          icon: "external",
          w: step,
          run: () => api.pin(id, false),
          keep: 9,
        });
      // The title keeps a readable width; tools it cannot spare go to the menu.
      const titleRoom = Math.min(150, r.w * 0.42);
      const width = () => tools.reduce((w, t) => w + t.w, 0);
      const hidden: Tool[] = [];
      while (tools.length && width() > r.w - closeSpace - titleRoom) {
        const least = tools.reduce((a, b) => (b.keep < a.keep ? b : a));
        tools.splice(tools.indexOf(least), 1);
        hidden.unshift(least);
      }
      const state = spec.busy || spec.unsaved ? 22 : 0;
      if (!compact) {
        // Glass over glass is unreadable, so a free window hides what it covers.
        chamfer(ui, { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }, 12);
        ui.ctx.fillStyle = alpha(colors.background, 0.96);
        ui.ctx.fill();
      }
      ui.windowFrame(
        id,
        spec.title,
        r,
        focused,
        () => drag(win),
        () => host.close(id),
        {
          touch,
          closable: spec.closable,
          closeDisabled: spec.closeDisabled,
          draggable: spec.draggable !== false,
          headerReserve: width() + state + 4,
          onFocus: () => {
            if (top()?.id !== id && !pip) host.focus(id);
          },
        },
      );
      const title = [...ui.hits].reverse().find((h) => h.id === `${id}-title`);
      if (title) wireTitle(win, title, { compact, pip, resizable });
      let x = r.x + r.w - closeSpace - width();
      if (state) {
        const at = { x: x - 20, y: r.y + (touch ? 22 : 21) - 7, w: 14, h: 14 };
        if (spec.busy) {
          const turn = ui.still() ? 0.6 : performance.now() / 260;
          ui.ctx.strokeStyle = colors.primary;
          ui.ctx.lineWidth = 2;
          ui.ctx.beginPath();
          ui.ctx.arc(at.x + 7, at.y + 7, 5.5, turn, turn + 4.4);
          ui.ctx.stroke();
          if (!ui.still()) ui.invalidate();
        } else drawIcon(ui, at, "dot", colors.warning);
      }
      for (const t of tools) {
        const box = {
          x,
          y: touch ? r.y : r.y + 8,
          w: t.icon ? button : t.w - 4,
          h: touch ? 44 : 27,
        };
        x += t.w;
        const run = () => {
          if (top()?.id !== id && !pip) host.focus(id);
          t.run(box);
        };
        if (t.icon) {
          iconButton(ui, t.id, t.label, t.icon, box, run, {
            disabled: t.disabled,
            selected: picker === id && t.id === `${id}-layout`,
          });
          drawTooltip(ui, t.id, t.label, { side: "bottom" });
        } else
          ui.button(
            t.id,
            own.find((a) => a.id === t.id)?.compactLabel ?? t.label,
            box,
            run,
            {
              variant: "ghost",
              disabled: t.disabled,
              description: `${spec.title}: ${t.label}`,
            },
          );
      }
      if (title)
        drawContextMenu(ui, `${id}-title`, [
          ...hidden
            .filter((t) => own.some((a) => a.id === t.id))
            .map((t): MenuEntry => ({
              id: t.id,
              label: t.label,
              icon: t.icon,
              disabled: t.disabled,
              action: () => t.run(r),
            })),
          ...api.menu(id),
        ]);
      drawLayouts(win);

      let y = r.y + (touch ? 44 : HEAD);
      if (typeof spec.busy === "number") {
        meter(ui, { x: r.x + 1, y: y - 1, w: r.w - 2, h: 2 }, spec.busy);
      }
      if (spec.tabs && !pip) {
        drawTabs(
          ui,
          `${id}-tabs`,
          { x: r.x + 8, y: y + 2, w: r.w - 16, h: touch ? 44 : 34 },
          spec.tabs,
        );
        y += touch ? 48 : 38;
      }
      const pad = pip ? 8 : compact ? 10 : 14;
      const viewport = {
        x: r.x + pad,
        y: y + (pip ? 4 : 10),
        w: Math.max(1, r.w - pad * 2),
        h: Math.max(1, r.y + r.h - y - (pip ? 12 : 22)),
      };
      scrollWindow(ui, win, viewport, (content) => body(viewport, content));
      if (resizable) handles(win, touch);
    },
    /** Landing preview, snap bar and minimise movement, above the windows. */
    drawFeedback() {
      if (moving) {
        const id = moving;
        ui.overlay({
          id: "window-landing",
          capture: false,
          rect: area,
          dismiss: () => {},
          draw: () => {
            if (landing) dropPreview(ui, zoneRect(landing, area));
            if (stack.get(id)) snapBar();
          },
        });
      }
      const now = performance.now();
      flights = flights.filter((f) => now - f.at < 190);
      if (!flights.length) return;
      ui.fluid = true;
      ui.invalidate();
      ui.overlay({
        id: "window-flight",
        capture: false,
        rect: area,
        dismiss: () => {},
        draw: () => {
          for (const { from, to, at } of flights) {
            const t = clamp((now - at) / 190, 0, 1);
            const k = 1 - (1 - t) ** 3;
            const mix = (a: number, b: number) => a + (b - a) * k;
            const box = {
              x: mix(from.x, to.x),
              y: mix(from.y, to.y),
              w: mix(from.w, to.w),
              h: mix(from.h, to.h),
            };
            ui.ctx.save();
            ui.ctx.globalAlpha = 0.75 * (1 - t * 0.6);
            chamfer(ui, box, 8);
            ui.ctx.fillStyle = alpha(colors.panel, 0.6);
            ui.ctx.fill();
            ui.ctx.strokeStyle = colors.primary;
            ui.ctx.lineWidth = 1.5;
            ui.ctx.stroke();
            ui.ctx.restore();
          }
        },
      });
    },
  };

  function drag(win: FloatingWindow) {
    const p = place(win);
    if (!grab || grab.id !== win.id) return;
    const at = ui.pointerPosition();
    const dx = at.x - grab.x,
      dy = at.y - grab.y;
    moving = win.id;
    if (p.corner) {
      const cx = grab.rect.x + dx + grab.rect.w / 2,
        cy = grab.rect.y + dy + grab.rect.h / 2;
      p.corner = `${cy < area.y + area.h / 2 ? "n" : "s"}${cx < area.x + area.w / 2 ? "w" : "e"}`;
      moving = "";
      return ui.invalidate();
    }
    if (p.zone || p.share) {
      // Pull the window off its zone at its own size, still under the pointer.
      const size = p.free.w > 0 ? p.free : { ...p.free, ...RESTORED };
      const along = clamp((grab.x - grab.rect.x) / grab.rect.w, 0, 1);
      grab.rect = {
        x: grab.x - size.w * along,
        y: grab.rect.y,
        w: size.w,
        h: size.h,
      };
      p.zone = p.share = undefined;
    }
    p.auto = false;
    p.free = fitRect(
      { ...grab.rect, x: grab.rect.x + dx, y: grab.rect.y + dy },
      area,
    );
    const spec = host.spec(win.id);
    landing =
      spec?.resizable === false
        ? undefined
        : (barZone(at.x, at.y) ?? edgeZone(area, at.x, at.y));
    ui.invalidate();
  }

  function wireTitle(
    win: FloatingWindow,
    title: CanvasUI["hits"][number],
    options: { compact: boolean; pip: boolean; resizable: boolean },
  ) {
    const id = win.id;
    const { press: pressed } = title;
    const r = win.rect;
    const s = interaction(ui, title.id);
    if (s.focused)
      plate(
        ui,
        {
          x: title.rect.x + 3,
          y: title.rect.y + 3,
          w: title.rect.w - 6,
          h: title.rect.h - 8,
        },
        { focused: true },
      );
    title.a11y = {
      role: "region",
      label: title.label,
      description: options.compact
        ? undefined
        : "Arrow keys move. Shift and arrow keys resize. Control and arrow keys snap",
    };
    title.press = () => {
      pressed?.();
      grab = { id, rect: { ...win.rect }, ...ui.pointerPosition() };
    };
    const done = () => {
      grab = undefined;
      moving = "";
      landing = undefined;
    };
    title.cancel = done;
    if (options.compact) {
      title.drag = () => {
        moving = "";
      };
      // Pull a phone window down by its title to put it away.
      title.drop = (_, y) => {
        const pulled = grab ? y - grab.y : 0;
        done();
        if (pulled > 90) api.minimise(id);
      };
      title.skipTab = true;
      return;
    }
    title.drop = () => {
      const zone = landing;
      done();
      if (zone) api.snap(id, zone);
      else save(id);
      ui.invalidate();
    };
    title.action = () => {
      const now = performance.now();
      const twice = lastTitle.id === id && now - lastTitle.at < 350;
      lastTitle = { id, at: twice ? -1e9 : now };
      if (options.pip) {
        if (twice) api.pin(id, false);
      } else if (options.resizable && (twice || s.focused))
        api.toggleMaximise(id);
    };
    title.key = (e) => {
      const by = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      }[e.key];
      // A gamepad uses the same directions to leave the title again.
      if (!by || options.pip || ui.inputModality === "gamepad") return false;
      const p = place(win);
      if (e.ctrlKey || e.metaKey) {
        if (!options.resizable) return true;
        if (e.key === "ArrowDown") {
          if (p.zone) api.snap(id, undefined);
          else api.minimise(id);
        } else
          api.snap(
            id,
            e.key === "ArrowLeft"
              ? "left-half"
              : e.key === "ArrowRight"
                ? "right-half"
                : "full",
          );
        return true;
      }
      const [dx, dy] = by.map((v) => v * 16);
      p.auto = false;
      p.free = e.shiftKey
        ? options.resizable
          ? resizeRect({ ...r }, "se", dx, dy, minimum(win), area)
          : p.free
        : fitRect({ ...r, x: r.x + dx, y: r.y + dy }, area);
      p.zone = p.share = undefined;
      save(id);
      return true;
    };
  }

  function handles(win: FloatingWindow, touch: boolean) {
    const r = win.rect;
    const p = place(win);
    if (p.zone === "full") return;
    const t = touch ? 14 : 6,
      k = touch ? 28 : 14;
    const c = ui.ctx;
    // Marks the corner most people reach for.
    const lit = ["se", "s", "e"].some(
      (e) => ui.hover === `${win.id}-size-${e}`,
    );
    c.strokeStyle = lit ? colors.primary : colors.border;
    c.lineWidth = 1.5;
    c.beginPath();
    for (const d of [5, 9]) {
      c.moveTo(r.x + r.w - 4 - d, r.y + r.h - 5);
      c.lineTo(r.x + r.w - 5, r.y + r.h - 4 - d);
    }
    c.stroke();
    const edges: Record<WindowEdge, [Rect, string]> = {
      n: [{ x: r.x + k, y: r.y - t + 2, w: r.w - k * 2, h: t }, "ns-resize"],
      s: [
        { x: r.x + k, y: r.y + r.h - t + 2, w: r.w - k * 2, h: t + 2 },
        "ns-resize",
      ],
      w: [
        { x: r.x - t + 2, y: r.y + k, w: t + 1, h: r.h - k * 2 },
        "ew-resize",
      ],
      e: [
        { x: r.x + r.w - 3, y: r.y + k, w: t + 1, h: r.h - k * 2 },
        "ew-resize",
      ],
      nw: [{ x: r.x - 3, y: r.y - 3, w: k, h: k / 2 }, "nwse-resize"],
      ne: [
        { x: r.x + r.w - k / 2, y: r.y - 3, w: k / 2 + 3, h: k / 2 + 3 },
        "nesw-resize",
      ],
      sw: [{ x: r.x - 3, y: r.y + r.h - k + 3, w: k, h: k }, "nesw-resize"],
      se: [
        { x: r.x + r.w - k + 3, y: r.y + r.h - k + 3, w: k, h: k },
        "nwse-resize",
      ],
    };
    for (const edge of Object.keys(edges) as WindowEdge[]) {
      const [rect, cursor] = edges[edge];
      const key = `${win.id}-size-${edge}`;
      const lift = () => {
        grab = undefined;
        save(win.id);
      };
      ui.hits.push({
        id: key,
        label: `Resize ${host.spec(win.id)?.title ?? win.id}`,
        rect,
        cursor,
        skipTab: true,
        press: () => {
          grab = { id: key, rect: { ...win.rect }, ...ui.pointerPosition() };
        },
        drag: () => {
          if (!grab || grab.id !== key) return;
          const at = ui.pointerPosition();
          p.zone = p.share = undefined;
          p.auto = false;
          p.free = resizeRect(
            grab.rect,
            edge,
            at.x - grab.x,
            at.y - grab.y,
            minimum(win),
            area,
          );
          ui.invalidate();
        },
        drop: lift,
        cancel: lift,
      });
    }
  }

  const BAR = { cell: 54, h: 38, pad: 10 };
  const barRect = (): Rect => {
    const w = SNAP_LAYOUTS.length * (BAR.cell + BAR.pad) + BAR.pad;
    return {
      x: area.x + (area.w - w) / 2,
      y: area.y + 10,
      w,
      h: BAR.h + BAR.pad * 2,
    };
  };
  const cellRect = (bar: Rect, i: number, zone: SnapZone) =>
    zoneRect(
      zone,
      {
        x: bar.x + BAR.pad + i * (BAR.cell + BAR.pad) - 2,
        y: bar.y + BAR.pad - 2,
        w: BAR.cell + 4,
        h: BAR.h + 4,
      },
      2,
    );
  /** Near the top while dragging, a bar offers every arrangement. */
  const barShows = () => {
    const { y } = ui.pointerPosition();
    return area.w > 520 && y < area.y + 120;
  };
  function barZone(x: number, y: number) {
    const bar = barRect();
    if (!barShows() || !contains(bar, x, y)) return undefined;
    for (const [i, zones] of SNAP_LAYOUTS.entries())
      for (const zone of zones)
        if (contains(cellRect(bar, i, zone), x, y)) return zone;
    return undefined;
  }
  const zoneCell = (r: Rect, lit: boolean, current = false) => {
    chamfer(ui, r, 3);
    ui.ctx.fillStyle = lit
      ? alpha(colors.primary, 0.55)
      : current
        ? alpha(colors.primary, 0.22)
        : colors.raised;
    ui.ctx.fill();
    ui.ctx.strokeStyle = lit || current ? colors.primary : colors.border;
    ui.ctx.lineWidth = 1;
    ui.ctx.stroke();
  };
  function snapBar() {
    if (!barShows()) return;
    const bar = barRect();
    const p = ui.pointerPosition();
    popupPanel(ui, bar);
    SNAP_LAYOUTS.forEach((zones, i) =>
      zones.forEach((zone) => {
        const cell = cellRect(bar, i, zone);
        zoneCell(cell, contains(cell, p.x, p.y));
      }),
    );
  }
  /** The same arrangements from the title bar, without dragging. */
  function drawLayouts(win: FloatingWindow) {
    if (picker !== win.id) return;
    const anchor = ui.hits.find((h) => h.id === `${win.id}-layout`)?.rect;
    if (!anchor) return void (picker = "");
    const cell = { w: 88, h: 56 },
      gap = 10,
      pad = 14;
    const placed = placePopup(
      anchor,
      { w: cell.w * 2 + gap + pad * 2, h: cell.h * 2 + gap + pad * 2 + 24 },
      area,
      { side: "bottom", align: "end", gap: 6 },
    );
    const r = placed.rect;
    const key = (zones: readonly SnapZone[], zone: SnapZone) =>
      `${win.id}-to-${zones.length}-${zone}`;
    const all = SNAP_LAYOUTS.flatMap((zones) =>
      zones.map((zone) => ({
        id: key(zones, zone),
        label: snapZoneLabels[zone],
        zone,
      })),
    );
    const lit = all.find(
      (x) => x.id === (ui.keyboard ? ui.focus : ui.hover),
    )?.zone;
    if (lit)
      ui.overlay({
        id: "window-layout-preview",
        capture: false,
        rect: area,
        dismiss: () => {},
        draw: () => dropPreview(ui, zoneRect(lit, area)),
      });
    ui.overlay({
      id: `${win.id}-layouts`,
      rect: r,
      motion: popupMotion(placed.side),
      dismiss: () => {
        picker = "";
        ui.invalidate();
      },
      key: (e) =>
        moveFocus(ui, e, all) || moveFocus(ui, e, all, { horizontal: true }),
      draw: () => {
        popupPanel(ui, r);
        ui.text(
          lit ? snapZoneLabels[lit] : "Choose a place",
          r.x + pad,
          r.y + 11,
          13,
          lit ? colors.primary : colors.textSecondary,
          r.w - pad * 2,
        );
        SNAP_LAYOUTS.forEach((zones, i) => {
          const box = {
            x: r.x + pad + (i % 2) * (cell.w + gap) - 3,
            y: r.y + pad + 24 + Math.floor(i / 2) * (cell.h + gap) - 3,
            w: cell.w + 6,
            h: cell.h + 6,
          };
          for (const zone of zones) {
            const id = key(zones, zone);
            const c = zoneRect(zone, box, 3);
            const current = places.get(win.id)?.zone === zone;
            const s = interaction(ui, id);
            zoneCell(c, s.hovered || s.focused, current);
            press(
              ui,
              id,
              c,
              { role: "option", label: snapZoneLabels[zone], checked: current },
              () => {
                picker = "";
                api.snap(win.id, zone);
              },
            );
          }
        });
      },
    });
  }
  return api;
}
