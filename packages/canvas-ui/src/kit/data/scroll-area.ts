import type { Rect } from "../../layout";
import { wornSkin } from "@sidereal/ui/theme";
import { palette, rgba, type CanvasKey, type CanvasUI } from "../../toolkit";
import { drawGlassFocusRing } from "../../glass-focus";
import { arrowDirection } from "../../input/focus-direction";
import {
  clamp,
  keyboardOnly,
  ownsKeyboard,
  prefersReducedMotion,
  touching,
  type Hit,
} from "./interaction";

export interface ScrollView {
  /** The visible part of the content, on screen. */
  readonly viewport: Rect;
  /** Screen position of the content's top left corner. */
  readonly x: number;
  readonly y: number;
  /** Content width to lay out to: the viewport, or wider with a sideways axis. */
  readonly w: number;
}
export interface ScrollContent {
  readonly w?: number;
  readonly h?: number;
}
export interface ScrollAreaOptions {
  readonly axis?: "x" | "y" | "both";
  readonly label?: string;
  /** Stay at the end while content grows, as a chat log does. */
  readonly anchor?: "start" | "end";
  /** Shade the edges that have more content behind them. */
  readonly shade?: boolean;
  /** The colour under the content, where it is not that of a window. */
  readonly ground?: () => string;
  /** Pixels per arrow key. */
  readonly step?: number;
  readonly reducedMotion?: () => boolean;
}
type Axis = "x" | "y";

/** Width a scrollbar takes from the content when it is shown. */
export const GUTTER = 11;
const FLING_DECAY = 325;
/** A wheel gesture that began in one area does not leak into its parent. */
const WHEEL_LATCH = 220;

type Chain = {
  wheel: (dy: number, dx: number) => boolean;
  pan: (dx: number, dy: number) => void;
};
const nesting = new WeakMap<CanvasUI, Chain[]>();

/** A clipped area with scrollbars, wheel, touch and keyboard scrolling.
 *
 * Draw any content inside `paint`, offset by `view.x` and `view.y`. Controls
 * outside the visible part stay reachable by Tab, and scroll into view. */
export function createScrollArea(
  ui: CanvasUI,
  id: string,
  options: ScrollAreaOptions = {},
) {
  const axis = options.axis ?? "y";
  const uses = { x: axis !== "y", y: axis !== "x" };
  const reduced = options.reducedMotion ?? prefersReducedMotion;
  const step = options.step ?? 48;
  const at = { x: 0, y: 0 };
  const limit = { x: 0, y: 0 };
  const fling = { x: 0, y: 0 };
  let content = { w: 0, h: 0 };
  let box: Rect = { x: 0, y: 0, w: 0, h: 0 };
  let glide:
    | { x: number; y: number; fromX: number; fromY: number; t: number }
    | undefined;
  let parent: Chain | undefined;
  let lastFrame = 0,
    lastWheel = -Infinity,
    lastPan = 0,
    lastFocus = "",
    grab = 0,
    dragging = "" as Axis | "",
    touched = false,
    atEnd = options.anchor === "end",
    measured = false;

  const settle = () => {
    at.x = clamp(at.x, 0, limit.x);
    at.y = clamp(at.y, 0, limit.y);
    if (measured) atEnd = options.anchor === "end" && at.y >= limit.y - 2;
  };
  const stop = () => {
    glide = undefined;
    fling.x = fling.y = 0;
  };
  /** Returns whether anything moved, so a parent can take over at the ends. */
  const by = (dx: number, dy: number) => {
    const { x, y } = at;
    if (uses.x) at.x += dx;
    if (uses.y) at.y += dy;
    settle();
    const moved = at.x !== x || at.y !== y;
    if (moved) ui.invalidate();
    return moved;
  };
  const to = (target: { x?: number; y?: number }, animate = false) => {
    stop();
    const x = clamp(target.x ?? at.x, 0, limit.x),
      y = clamp(target.y ?? at.y, 0, limit.y);
    if (x === at.x && y === at.y) return;
    if (animate && !reduced())
      glide = { x, y, fromX: at.x, fromY: at.y, t: performance.now() };
    else {
      at.x = x;
      at.y = y;
      settle();
    }
    ui.invalidate();
  };
  const chain: Chain = {
    wheel(dy, dx) {
      stop();
      const now = performance.now();
      if (by(dx, dy)) {
        lastWheel = now;
        return true;
      }
      if (now - lastWheel < WHEEL_LATCH) {
        lastWheel = now;
        return true;
      }
      return parent?.wheel(dy, dx) ?? false;
    },
    pan(dx, dy) {
      const now = performance.now(),
        dt = Math.max(1, now - lastPan);
      lastPan = now;
      const { x, y } = at;
      by(-dx, -dy);
      const movedX = at.x - x,
        movedY = at.y - y;
      // A short average keeps one late event from deciding the throw.
      fling.x = fling.x * 0.4 + (movedX / dt) * 0.6;
      fling.y = fling.y * 0.4 + (movedY / dt) * 0.6;
      const restX = dx + movedX,
        restY = dy + movedY;
      if (restX || restY)
        if (parent) parent.pan(restX, restY);
        else if (restY) ui.scroll(-restY, box.x, box.y);
    },
  };
  const press = () => {
    stop();
    lastPan = performance.now();
  };
  const release = () => {
    touched = false;
    if (reduced() || performance.now() - lastPan > 90) stop();
    ui.invalidate();
  };
  const page = () => Math.max(step, box.h - step);
  const key = (e: CanvasKey): boolean => {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const y = glide?.y ?? at.y,
      x = glide?.x ?? at.x;
    const go = (target: { x?: number; y?: number }) => {
      to(target, true);
      return true;
    };
    if (uses.y && limit.y > 0) {
      if (e.code === "PageDown") return go({ y: y + page() });
      if (e.code === "PageUp") return go({ y: y - page() });
      if (e.key === "ArrowDown" && y < limit.y) return go({ y: y + step });
      if (e.key === "ArrowUp" && y > 0) return go({ y: y - step });
      if (e.key === "Home") return go({ y: 0 });
      if (e.key === "End") return go({ y: limit.y });
    }
    if (uses.x && limit.x > 0) {
      if (e.key === "ArrowRight" && x < limit.x) return go({ x: x + step });
      if (e.key === "ArrowLeft" && x > 0) return go({ x: x - step });
    }
    return false;
  };
  /** An arrow key goes to the next control when that is in sight or nearly so.
   * Otherwise the area scrolls, so nothing between two controls is skipped. */
  const toControl = (e: CanvasKey) => {
    const direction = arrowDirection(e.key);
    if (!direction || e.ctrlKey || e.metaKey || e.altKey) return false;
    const next = ui.focusInDirection(direction);
    const r = next?.home ?? next?.rect;
    if (!r) return false;
    const near =
      r.y < box.y + box.h + step &&
      r.y + r.h > box.y - step &&
      r.x < box.x + box.w + step &&
      r.x + r.w > box.x - step;
    return (near || !next!.home) && ui.moveFocus(direction);
  };
  const intoView = (r: Rect, margin = 8, animate = false) => {
    const reach = (from: number, size: number, start: number, view: number) =>
      start - margin < from || size + margin * 2 > view
        ? start - margin
        : start + size + margin > from + view
          ? start + size + margin - view
          : from;
    to(
      {
        x: uses.x ? reach(at.x, r.w, r.x, box.w) : at.x,
        y: uses.y ? reach(at.y, r.h, r.y, box.h) : at.y,
      },
      animate,
    );
  };
  const advance = () => {
    const now = performance.now(),
      dt = Math.min(50, now - lastFrame);
    lastFrame = now;
    if (glide) {
      const t = Math.min(1, (now - glide.t) / 170),
        eased = 1 - (1 - t) ** 3;
      at.x = glide.fromX + (glide.x - glide.fromX) * eased;
      at.y = glide.fromY + (glide.y - glide.fromY) * eased;
      if (t === 1) glide = undefined;
    } else if (!touched && (fling.x || fling.y)) {
      const { x, y } = at;
      at.x += fling.x * dt;
      at.y += fling.y * dt;
      settle();
      const decay = Math.exp(-dt / FLING_DECAY);
      fling.x = at.x === x || Math.abs(fling.x) < 0.02 ? 0 : fling.x * decay;
      fling.y = at.y === y || Math.abs(fling.y) < 0.02 ? 0 : fling.y * decay;
    } else return;
    ui.fluid = true;
    ui.invalidate();
  };
  /** Touch panning works from anywhere in the content, including on a button.
   * It is attached on press, so a mouse press keeps its ordinary click. */
  const makePannable = (hit: Hit) => {
    if (hit.drag || hit.change) return;
    const before = hit.press;
    hit.press = function (this: Hit) {
      before?.call(this);
      press();
      if (!touching(ui) || this.drag) return;
      this.drag = (dx, dy) => {
        touched = true;
        // Follow one direction, so a slightly slanted swipe does not wander.
        if (axis === "both") {
          if (Math.abs(dx) > Math.abs(dy) * 2) dy = 0;
          else if (Math.abs(dy) > Math.abs(dx) * 2) dx = 0;
        }
        chain.pan(dx, dy);
      };
      const cancel = this.cancel;
      this.cancel = () => {
        cancel?.();
        release();
      };
      this.drop = () => {
        cancel?.();
        release();
      };
    };
  };
  const bar = (which: Axis, r: Rect) => {
    const vertical = which === "y",
      size = vertical ? r.h : r.w,
      view = vertical ? box.h : box.w,
      max = limit[which];
    if (max <= 0 || size < 24) return;
    const length = clamp((size * view) / (max + view), 26, size),
      travel = size - length,
      offset = (at[which] / max) * travel;
    const barId = `${id}-scroll${which}`;
    const live = dragging === which || ui.hover === barId;
    const c = ui.ctx,
      thick = live ? 6 : 3;
    c.save();
    c.fillStyle = palette.line;
    c.globalAlpha = live ? 0.35 : 0.2;
    if (vertical) c.fillRect(r.x + r.w - 4, r.y, 1, r.h);
    else c.fillRect(r.x, r.y + r.h - 4, r.w, 1);
    c.globalAlpha = live ? 1 : 0.75;
    c.fillStyle = live ? palette.blue : palette.line;
    c.beginPath();
    if (vertical)
      c.roundRect(r.x + r.w - 2 - thick, r.y + offset, thick, length, 2);
    else c.roundRect(r.x + offset, r.y + r.h - 2 - thick, length, thick, 2);
    c.fill();
    c.restore();
    const pointer = () => {
      const p = ui.pointerPosition();
      return vertical ? p.y - r.y : p.x - r.x;
    };
    const follow = () => {
      if (travel > 0) to({ [which]: ((pointer() - grab) / travel) * max });
    };
    ui.hits.push({
      id: barId,
      label: `Scroll ${options.label ?? "content"}`,
      rect: r,
      skipTab: true,
      a11y: {
        role: "slider",
        label: `Scroll ${options.label ?? "content"}`,
        valueText: `${Math.round((at[which] / max) * 100)}%`,
      },
      press: () => {
        dragging = which;
        const p = pointer(),
          start = (at[which] / max) * travel;
        // A press on the track brings the thumb under the pointer.
        grab = p >= start && p <= start + length ? p - start : length / 2;
        follow();
      },
      drag: follow,
      drop: () => {
        dragging = "";
      },
      cancel: () => {
        dragging = "";
      },
      wheel: chain.wheel,
    });
  };
  const shade = () => {
    const c = ui.ctx,
      depth = 16;
    const edge = (r: Rect, x0: number, y0: number, x1: number, y1: number) => {
      const g = c.createLinearGradient(x0, y0, x1, y1);
      // On a screen in the world the ground may be bright.
      const skin = wornSkin(),
        ground =
          options.ground?.() ??
          skin?.panel?.window ??
          skin?.surface?.panelBottom ??
          "#020b1f";
      g.addColorStop(0, rgba(ground, 0.85));
      g.addColorStop(1, rgba(ground, 0));
      c.fillStyle = g;
      c.fillRect(r.x, r.y, r.w, r.h);
    };
    const { x, y, w, h } = box;
    if (at.y > 1) edge({ x, y, w, h: depth }, 0, y, 0, y + depth);
    if (at.y < limit.y - 1)
      edge({ x, y: y + h - depth, w, h: depth }, 0, y + h, 0, y + h - depth);
    if (at.x > 1) edge({ x, y, w: depth, h }, x, 0, x + depth, 0);
    if (at.x < limit.x - 1)
      edge({ x: x + w - depth, y, w: depth, h }, x + w, 0, x + w - depth, 0);
  };

  /** `content` is only needed when the size is known before painting. */
  function draw(
    r: Rect,
    paint: (view: ScrollView) => number | ScrollContent | void,
    known?: ScrollContent,
  ) {
    if (r.w <= 0 || r.h <= 0) return;
    const c = ui.ctx;
    let stack = nesting.get(ui);
    if (!stack) nesting.set(ui, (stack = []));
    parent = stack.at(-1);
    if (known) content = { w: known.w ?? 0, h: known.h ?? 0 };
    // Bars take their space only when needed. Narrower content never gets
    // shorter, so reserving it cannot flip back and forth.
    const barY = uses.y && content.h > r.h + 0.5;
    const barX = uses.x && content.w > r.w - (barY ? GUTTER : 0) + 0.5;
    box = {
      x: r.x,
      y: r.y,
      w: Math.max(0, r.w - (barY ? GUTTER : 0)),
      h: Math.max(0, r.h - (barX ? GUTTER : 0)),
    };
    const fit = () => {
      limit.x = uses.x ? Math.max(0, content.w - box.w) : 0;
      limit.y = uses.y ? Math.max(0, content.h - box.h) : 0;
      if (atEnd && !touched) at.y = limit.y;
      settle();
    };
    if (known || measured) fit();
    advance();

    const surface: Hit = {
      id: `${id}-scroll`,
      label: options.label ?? "Scroll area",
      a11y: { role: "region", label: options.label ?? "Scroll area" },
      rect: r,
      skipTab: true,
      action: () => {},
      wheel: chain.wheel,
      key,
    };
    makePannable(surface);
    ui.hits.push(surface);
    const firstHit = ui.hits.length,
      firstPanel = ui.panels.length;
    const origin = { x: box.x - at.x, y: box.y - at.y };
    c.save();
    c.beginPath();
    c.rect(box.x, box.y, box.w, box.h);
    c.clip();
    stack.push(chain);
    const used = paint({
      viewport: box,
      ...origin,
      w: uses.x ? Math.max(box.w, content.w) : box.w,
    });
    stack.pop();
    if (options.shade !== false) shade();
    c.restore();

    if (!known) {
      const next =
        typeof used === "number"
          ? { w: 0, h: used }
          : { w: used?.w ?? 0, h: used?.h ?? 0 };
      if (
        !measured ||
        Math.abs(next.h - content.h) > 0.5 ||
        Math.abs(next.w - content.w) > 0.5
      ) {
        content = next;
        ui.invalidate();
      }
    }
    measured = true;
    fit();

    // Clip controls, but keep a keyboard stop for those scrolled out of sight.
    const inside = ui.hits.splice(firstHit);
    let stops = 0;
    const right = box.x + box.w,
      bottom = box.y + box.h;
    for (const hit of inside) {
      const { rect } = hit;
      const x = Math.max(box.x, rect.x),
        y = Math.max(box.y, rect.y),
        w = Math.min(right, rect.x + rect.w) - x,
        h = Math.min(bottom, rect.y + rect.h) - y;
      const visible = w > 0 && h > 0;
      const stop = !hit.skipTab && !hit.disabled;
      if (!visible && !stop) continue;
      if (stop) {
        stops++;
        if (
          hit.id === ui.focus &&
          hit.id !== lastFocus &&
          ui.keyboard &&
          ui.inputModality !== "pointer" &&
          rect.w >= 1
        )
          intoView({
            x: rect.x - origin.x,
            y: rect.y - origin.y,
            w: rect.w,
            h: rect.h,
          });
      }
      if (stop && (!visible || h < rect.h || w < rect.w)) hit.home ??= rect;
      hit.rect = visible ? { x, y, w, h } : keyboardOnly(box);
      makePannable(hit);
      if (!hit.edit && !hit.change && !hit.grid && !hit.choices) {
        const own = hit.key;
        hit.key = (e) =>
          (own?.(e) ?? false) || (ownsKeyboard(ui) && (toControl(e) || key(e)));
      }
      ui.hits.push(hit);
    }
    lastFocus = ui.focus;
    const clipped = ui.panels.splice(firstPanel);
    for (const p of clipped) {
      const x = Math.max(box.x, p.x),
        y = Math.max(box.y, p.y),
        w = Math.min(right, p.x + p.w) - x,
        h = Math.min(bottom, p.y + p.h) - y;
      if (w > 0 && h > 0) ui.panels.push({ x, y, w, h });
    }
    // With nothing else to focus, the area itself takes the arrow keys.
    if (!stops && (limit.y > 0 || limit.x > 0)) {
      surface.skipTab = false;
      if (ui.focus === surface.id && ui.keyboard) drawGlassFocusRing(ui, r);
    }
    if (barY) bar("y", { x: r.x + r.w - GUTTER, y: r.y, w: GUTTER, h: box.h });
    if (barX) bar("x", { x: r.x, y: r.y + r.h - GUTTER, w: box.w, h: GUTTER });
  }

  return {
    draw,
    get x() {
      return at.x;
    },
    get y() {
      return at.y;
    },
    /** How far the content extends past the visible part. */
    get limit() {
      return { x: limit.x, y: limit.y };
    },
    /** The visible part on screen, from the last paint. */
    get viewport() {
      return box;
    },
    scrollBy: by,
    scrollTo: to,
    /** Reveal a rectangle given in content coordinates. */
    scrollIntoView: intoView,
    toEnd: () => {
      atEnd = options.anchor === "end";
      to({ y: limit.y }, true);
    },
    /** For a control that decides itself whether a touch drags it or scrolls. */
    pan: (dx: number, dy: number) => {
      touched = true;
      chain.pan(dx, dy);
    },
    release,
    /** Call each frame while something is dragged near the edges. */
    edgeScroll(x: number, y: number) {
      const reach = 36;
      const pull = (p: number, start: number, size: number) =>
        p < start + reach
          ? -clamp((start + reach - p) / reach, 0, 1)
          : p > start + size - reach
            ? clamp((p - start - size + reach) / reach, 0, 1)
            : 0;
      if (
        by(
          uses.x ? pull(x, box.x, box.w) * 9 : 0,
          uses.y ? pull(y, box.y, box.h) * 9 : 0,
        )
      )
        ui.fluid = true;
    },
    key,
  };
}
export type ScrollArea = ReturnType<typeof createScrollArea>;
