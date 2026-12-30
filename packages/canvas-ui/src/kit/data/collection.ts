import type { GlassA11yMeta } from "../../glass-focus";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI, GridNavigation } from "../../toolkit";
import {
  clamp,
  isEnter,
  isPressed,
  isSpace,
  keyboardOnly,
  ownsKeyboard,
  pushControl,
  touching,
  type Hit,
} from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawPlaceholder,
  drawSpinner,
  drawStatusMessage,
  type CollectionStatus,
  type ItemState,
} from "./paint";
import { createScrollArea, GUTTER } from "./scroll-area";
import { pickSelection, type Selection, type SelectionMode } from "./selection";

/** Where each item sits, in content coordinates. Computed once per data set. */
export interface CollectionLayout {
  readonly height: number;
  rect(index: number): Rect;
  /** Indices that can touch the vertical span, first inclusive, last exclusive. */
  range(top: number, bottom: number): readonly [number, number];
  /** Next index for an arrow key; the current one when there is none. */
  step(index: number, dx: number, dy: number): number;
}

export interface CollectionProps<T> {
  /** Pass a new array when the data changes: layout is cached per array. */
  readonly items: readonly T[];
  readonly keyOf: (item: T, index: number) => string;
  /** Spoken name, also used to jump by typing. */
  readonly labelOf: (item: T, index: number) => string;
  readonly render: (item: T, r: Rect, state: ItemState, index: number) => void;
  readonly mode?: SelectionMode;
  readonly selected?: Selection;
  readonly onSelect?: (next: Selection, key: string) => void;
  /** Enter or a double click; a single click with `activateOnClick`. */
  readonly onActivate?: (item: T, index: number) => void;
  readonly activateOnClick?: boolean;
  readonly onContext?: (item: T, index: number, at: Rect) => void;
  readonly isDisabled?: (item: T, index: number) => boolean;
  /** Headings scroll with the rows but take no focus or selection. */
  readonly isHeading?: (item: T, index: number) => boolean;
  readonly stickyHeadings?: boolean;
  readonly describe?: (item: T, index: number) => Partial<GlassA11yMeta>;
  /** Shown instead of the rows. */
  readonly status?: CollectionStatus;
  /** Runs once per loaded length, when the end comes near. */
  readonly onEndReached?: () => void;
  readonly endThreshold?: number;
  readonly loadingMore?: boolean;
  readonly loadMoreError?: string;
  readonly hint?: string;
  /** Extra keys for the row with the cursor. Runs first. */
  readonly onKey?: (e: CanvasKey, item: T, index: number) => boolean;
  /** Add behaviour such as dragging to the row's own control. */
  readonly decorate?: (hit: Hit, item: T, index: number, r: Rect) => void;
  /** Changes when row sizes change without new data. */
  readonly layoutKey?: unknown;
}

const FOOTER = 40;

/** Shared engine for the virtual list, grid and masonry: only visible items are
 * drawn, and the whole collection is a single Tab stop. */
export function createCollection<T>(
  ui: CanvasUI,
  id: string,
  options: {
    readonly label: string;
    readonly reducedMotion?: () => boolean;
    readonly anchor?: "start" | "end";
    readonly shade?: boolean;
    /** Hold what is on screen still when rows arrive above it. "scrolled"
     * leaves a list at its very top there, so newest-first feeds show arrivals. */
    readonly keepPlace?: "always" | "scrolled";
    readonly layout: (
      props: CollectionProps<T>,
      width: number,
    ) => CollectionLayout;
    /** Height of one loading placeholder. */
    readonly placeholder?: number;
  },
) {
  const area = createScrollArea(ui, id, {
    label: options.label,
    reducedMotion: options.reducedMotion,
    anchor: options.anchor,
    shade: options.shade,
  });
  const focusId = `${id}-focus`;
  let painted: CollectionProps<T> | undefined;
  let cursor = "",
    cursorAt = 0,
    anchor = "",
    wanted: string | undefined,
    typed = "",
    typedAt = 0,
    clicked = "",
    clickedAt = -Infinity,
    reportedEnd = -1;
  let layout: CollectionLayout | undefined;
  let laidOut:
    | {
        items: readonly T[];
        width: number;
        key: unknown;
        layout: unknown;
      }
    | undefined;
  let headings: number[] = [];
  let current: CollectionProps<T> | undefined;

  const indexOf = (key: string, near = cursorAt) => {
    const p = current;
    if (!p || !key) return -1;
    if (
      near < p.items.length &&
      near >= 0 &&
      p.keyOf(p.items[near], near) === key
    )
      return near;
    return p.items.findIndex((item, i) => p.keyOf(item, i) === key);
  };
  const heading = (i: number) => !!current?.isHeading?.(current.items[i], i);
  const disabled = (i: number) => !!current?.isDisabled?.(current.items[i], i);
  const place = (i: number) => {
    const p = current;
    if (!p || i < 0 || i >= p.items.length) return;
    cursorAt = i;
    cursor = p.keyOf(p.items[i], i);
  };
  const moveTo = (i: number, animate = false) => {
    place(i);
    if (layout) area.scrollIntoView(layout.rect(i), 6, animate);
    ui.invalidate();
  };
  /** Step over headings; stay put when there is nothing further. */
  const seek = (from: number, direction: 1 | -1) => {
    const count = current?.items.length ?? 0;
    for (let i = from; i >= 0 && i < count; i += direction)
      if (!heading(i)) return i;
    return -1;
  };
  const pick = (i: number, shift: boolean, toggle: boolean) => {
    const p = current;
    if (!p || !p.onSelect || disabled(i) || heading(i)) return;
    const selected = p.selected ?? new Set<string>();
    const key = p.keyOf(p.items[i], i);
    const next = pickSelection({
      mode: p.mode ?? "none",
      selected,
      index: i,
      anchor: shift ? indexOf(anchor, i) : -1,
      keyAt: (n) => p.keyOf(p.items[n], n),
      skip: (n) => heading(n) || disabled(n),
      shift,
      toggle,
    });
    if (!shift || !anchor) anchor = key;
    if (next !== selected) p.onSelect(next, key);
  };
  const activate = (i: number) => {
    const p = current;
    if (p?.onActivate && !disabled(i)) p.onActivate(p.items[i], i);
  };
  const rowRect = (i: number): Rect => {
    const v = area.viewport,
      r = layout?.rect(i) ?? { x: 0, y: 0, w: 0, h: 0 };
    return { x: v.x + r.x - area.x, y: v.y + r.y - area.y, w: r.w, h: r.h };
  };
  const context = (i: number, x?: number, y?: number) => {
    const p = current;
    if (!p?.onContext || disabled(i) || heading(i)) return;
    const r = rowRect(i);
    p.onContext(
      p.items[i],
      i,
      x === undefined
        ? { x: r.x + r.w - 8, y: r.y, w: 0, h: r.h }
        : { x, y: y ?? r.y, w: 0, h: 0 },
    );
  };
  const search = (text: string) => {
    const p = current!;
    const now = performance.now();
    typed = now - typedAt > 700 ? text : typed + text;
    typedAt = now;
    const wantedText = typed.toLowerCase(),
      count = p.items.length;
    // A repeated first letter steps through matches; longer text refines.
    const from = typed.length === 1 ? 1 : 0;
    for (let n = from; n < count + from; n++) {
      const i = (cursorAt + n) % count;
      if (
        !heading(i) &&
        p.labelOf(p.items[i], i).toLowerCase().startsWith(wantedText)
      ) {
        moveTo(i);
        return true;
      }
    }
    return false;
  };
  const key = (e: CanvasKey): boolean => {
    const p = current;
    if (!p || !layout || !p.items.length) return false;
    const item = p.items[cursorAt];
    if (item !== undefined && p.onKey?.(e, item, cursorAt)) {
      ui.keyboard = true;
      return true;
    }
    if (e.altKey) return false;
    const command = e.ctrlKey || e.metaKey;
    if (command) {
      if (e.code !== "KeyA" || !p.onSelect || !p.mode) return false;
      if (p.mode === "none" || p.mode === "single") return false;
      const all = new Set<string>();
      p.items.forEach((it, i) => {
        if (!heading(i) && !disabled(i)) all.add(p.keyOf(it, i));
      });
      p.onSelect(all, cursor);
      return true;
    }
    const go = (i: number, direction: 1 | -1) => {
      let next = seek(clamp(i, 0, p.items.length - 1), direction);
      if (next < 0)
        next = seek(clamp(i, 0, p.items.length - 1), direction === 1 ? -1 : 1);
      if (next < 0) return true;
      ui.keyboard = true;
      ui.focus = focusId;
      if (e.shiftKey && !anchor) anchor = cursor;
      moveTo(next);
      if (e.shiftKey && (p.mode === "range" || p.mode === "check"))
        pick(next, true, false);
      return true;
    };
    switch (e.key) {
      case "ArrowDown":
        return go(layout.step(cursorAt, 0, 1), 1);
      case "ArrowUp":
        return go(layout.step(cursorAt, 0, -1), -1);
      case "ArrowRight":
      case "ArrowLeft": {
        const step = e.key === "ArrowRight" ? 1 : -1;
        const next = layout.step(cursorAt, step, 0);
        return next === cursorAt ? false : go(next, step);
      }
      case "Home":
        return go(0, 1);
      case "End":
        return go(p.items.length - 1, -1);
      case "PageDown":
      case "PageUp": {
        const down = e.key === "PageDown",
          here = layout.rect(cursorAt),
          view = area.viewport.h;
        const y = here.y + (down ? view : -view);
        const [first, last] = layout.range(y, y + 1);
        return go(
          down ? Math.max(cursorAt + 1, first) : Math.min(cursorAt - 1, last),
          down ? 1 : -1,
        );
      }
    }
    if (!ownsKeyboard(ui)) return false;
    if (isEnter(e)) {
      if (e.repeat) return true;
      if (p.onActivate) activate(cursorAt);
      else pick(cursorAt, e.shiftKey, p.mode !== "single");
      return true;
    }
    if (isSpace(e)) {
      if (e.repeat) return true;
      if (typed && performance.now() - typedAt < 700) return search(" ");
      if (p.onSelect) pick(cursorAt, e.shiftKey, true);
      else activate(cursorAt);
      return true;
    }
    return e.key.length === 1 && search(e.key);
  };
  const grid: GridNavigation = {
    hint: "",
    enter: () => {
      ui.focus = focusId;
      if (current && indexOf(cursor) < 0) place(seek(0, 1));
      if (cursorAt >= 0 && layout && current?.items.length)
        area.scrollIntoView(layout.rect(cursorAt), 6);
    },
    // `key` on the control itself runs first and sees modifiers.
    key: () => false,
  };
  const sync = (p: CollectionProps<T>) => {
    current = p;
    const at = indexOf(cursor);
    if (at >= 0) cursorAt = at;
    else if (p.items.length) {
      // The row went away: keep the place rather than jumping to the top.
      const near = clamp(cursorAt, 0, p.items.length - 1);
      const i = seek(near, 1);
      place(i >= 0 ? i : seek(near, -1));
    }
  };

  /** The first whole row on screen, and how far it is from the top edge. */
  const holdPlace = () => {
    if (!layout || !painted) return;
    if (options.keepPlace === "scrolled" && area.y < 1) return;
    if (options.anchor === "end" && area.y >= area.limit.y - 2) return;
    const [first, last] = layout.range(area.y, area.y + area.viewport.h);
    for (let i = first; i < last; i++) {
      // Sticky headings move. Read-only chat entries scroll like ordinary rows.
      if (painted.stickyHeadings && painted.isHeading?.(painted.items[i], i))
        continue;
      const y = layout.rect(i).y;
      if (y >= area.y - 0.5 || i === last - 1)
        return {
          key: painted.keyOf(painted.items[i], i),
          offset: area.y - y,
        };
    }
  };

  function draw(r: Rect, p: CollectionProps<T>) {
    sync(p);
    grid.hint =
      p.hint ??
      (p.onActivate
        ? "Arrow keys move. Enter opens" + (p.onSelect ? ". Space selects" : "")
        : "Arrow keys move. Space selects");
    if (p.status) {
      if (p.status.kind === "loading" && options.placeholder) {
        const step = options.placeholder;
        ui.scrollRegion(r, () => {
          for (let i = 0; i * step < r.h; i++)
            drawPlaceholder(
              ui,
              { x: r.x + 10, y: r.y + i * step, w: r.w - 20, h: step },
              i,
            );
        });
        // Keeps the mark visible while the rows are only outlines.
        drawSpinner(ui, r.x + r.w - 26, r.y + 8);
      } else drawStatusMessage(ui, id, r, p.status);
      return;
    }
    const footer = p.loadingMore || p.loadMoreError ? FOOTER : 0;
    // Laying out before painting gives the scroll area its true size at once.
    const measure = (w: number) => {
      if (
        !layout ||
        laidOut?.items !== p.items ||
        laidOut.width !== w ||
        laidOut.key !== p.layoutKey
      ) {
        layout = options.layout(p, w);
        laidOut = { items: p.items, width: w, key: p.layoutKey, layout };
        headings = [];
        if (p.isHeading)
          for (let i = 0; i < p.items.length; i++)
            if (heading(i)) headings.push(i);
      }
      return layout;
    };
    const held = options.keepPlace && laidOut?.items !== p.items && holdPlace();
    let width = r.w;
    if (measure(width).height + footer > r.h + 0.5) {
      width = r.w - GUTTER;
      measure(width);
    }
    const size = layout!.height + footer;
    if (held && wanted === undefined) {
      const i = p.items.findIndex((item, n) => p.keyOf(item, n) === held.key);
      const y = i < 0 ? area.y : layout!.rect(i).y + held.offset;
      if (Math.abs(y - area.y) > 0.5) {
        area.draw(r, () => {}, { h: size });
        area.scrollTo({ y });
      }
    }
    if (wanted !== undefined) {
      const i = indexOf(wanted);
      wanted = undefined;
      if (i >= 0) {
        place(i);
        area.draw(r, () => {}, { h: size });
        area.scrollIntoView(layout!.rect(i), 6);
      }
    }
    painted = p;
    area.draw(
      r,
      (view) => {
        const lay = layout!;
        const top = view.viewport.y - view.y,
          [first, last] = lay.range(top, top + view.viewport.h);
        const focused = ui.focus === focusId && ui.keyboard;
        const cursorItem = p.items[cursorAt];
        if (cursorItem !== undefined && !heading(cursorAt)) {
          const label = p.labelOf(cursorItem, cursorAt);
          ui.hits.push({
            id: focusId,
            grid,
            rect: keyboardOnly(view.viewport),
            label,
            key,
            context: () => context(cursorAt),
            action: () => {},
            a11y: {
              role: "option",
              label,
              selected: p.selected?.has(cursor),
              disabled: disabled(cursorAt),
              position: { index: cursorAt, total: p.items.length },
              ...p.describe?.(cursorItem, cursorAt),
            },
          });
        }
        for (let i = first; i < last; i++) {
          const item = p.items[i];
          if (item === undefined) continue;
          const at = lay.rect(i),
            box = { x: view.x + at.x, y: view.y + at.y, w: at.w, h: at.h };
          if (
            box.y >= view.viewport.y + view.viewport.h ||
            box.y + box.h <= view.viewport.y
          )
            continue;
          if (heading(i)) {
            p.render(item, box, {}, i);
            continue;
          }
          const itemKey = p.keyOf(item, i),
            rowId = `${id}:${itemKey}`,
            off = disabled(i),
            isCursor = itemKey === cursor;
          const row = pushControl(ui, {
            id: rowId,
            label: p.labelOf(item, i),
            rect: box,
            skipTab: true,
            disabled: off,
            key,
            press: () => place(i),
            context: (e) => {
              place(i);
              ui.focus = focusId;
              context(i, e.x, e.y);
            },
            action: (e) => {
              ui.focus = focusId;
              place(i);
              const now = performance.now();
              const twice = clicked === itemKey && now - clickedAt < 350;
              clicked = twice ? "" : itemKey;
              clickedAt = now;
              if (twice && !p.activateOnClick) return activate(i);
              if (p.mode !== "check")
                pick(i, !!e?.shiftKey, touching(ui) && p.mode === "range");
              if (p.activateOnClick) activate(i);
            },
          });
          p.decorate?.(row, item, i, box);
          const controls = ui.hits.length;
          const inside = ui.focus.startsWith(`${rowId}/`);
          p.render(
            item,
            box,
            {
              selected: p.selected?.has(itemKey),
              disabled: off,
              hovered:
                !off &&
                (ui.hover === rowId || ui.hover.startsWith(`${rowId}/`)),
              pressed: !off && isPressed(ui, rowId),
              focused: isCursor && focused,
            },
            i,
          );
          // Tab goes from the row to its own controls, then out of the list.
          for (let n = controls; n < ui.hits.length; n++) {
            const hit = ui.hits[n];
            if (!isCursor && !inside) hit.skipTab = true;
            const press = hit.press,
              own = hit.key;
            hit.press = function (this: Hit) {
              place(i);
              press?.call(this);
            };
            hit.key = (e) => {
              if (own?.(e)) return true;
              if (hit.edit || hit.change) return false;
              if (e.key === "Escape") {
                ui.focus = focusId;
                ui.keyboard = true;
                return true;
              }
              return /^(Arrow(Up|Down)|Home|End)$/.test(e.key) && key(e);
            };
          }
        }
        if (p.stickyHeadings && headings.length) {
          let n = headings.length - 1;
          while (n >= 0 && lay.rect(headings[n]).y > top) n--;
          if (n >= 0) {
            const i = headings[n],
              at = lay.rect(i),
              next = headings[n + 1];
            const push =
              next === undefined
                ? 0
                : Math.min(0, lay.rect(next).y - top - at.h);
            if (at.y < top) {
              const box = {
                x: view.x + at.x,
                y: view.viewport.y + push,
                w: at.w,
                h: at.h,
              };
              ui.ctx.fillStyle = alpha("#041a38", 0.97);
              ui.ctx.fillRect(box.x, box.y, box.w, box.h);
              p.render(p.items[i], box, {}, i);
            }
          }
        }
        if (footer) {
          const box = {
            x: view.x,
            y: view.y + lay.height,
            w: view.w,
            h: FOOTER,
          };
          if (p.loadMoreError) {
            const bw = Math.min(84, box.w / 2);
            boxText(
              ui,
              p.loadMoreError,
              { ...box, x: box.x + 10, w: box.w - bw - 24 },
              14,
              colors.danger,
            );
            ui.button(
              `${id}-more-retry`,
              "Retry",
              { x: box.x + box.w - bw - 4, y: box.y + 5, w: bw, h: 30 },
              () => p.onEndReached?.(),
            );
          } else {
            drawSpinner(ui, box.x + 12, box.y + 12);
            boxText(
              ui,
              "Loading more",
              { ...box, x: box.x + 38, w: box.w - 44 },
              14,
              colors.textSecondary,
            );
          }
        }
        if (
          p.onEndReached &&
          !footer &&
          last >= p.items.length - (p.endThreshold ?? 5) &&
          reportedEnd !== p.items.length
        ) {
          reportedEnd = p.items.length;
          p.onEndReached();
        }
      },
      { h: size },
    );
  }

  return {
    draw,
    area,
    focusId,
    rowRect,
    /** Place of an item in the content, as of the last paint. */
    itemRect(key: string) {
      const i = indexOf(key);
      return i < 0 ? undefined : layout?.rect(i);
    },
    /** The row under keyboard focus, or the last one used. */
    get cursor() {
      return cursor;
    },
    get cursorIndex() {
      return cursorAt;
    },
    /** Move the cursor and scroll it into view, now or once the row exists. */
    reveal(key: string) {
      wanted = key;
      ui.invalidate();
    },
    focus(key?: string) {
      if (key) wanted = key;
      ui.focus = focusId;
      ui.invalidate();
    },
    indexAt(y: number) {
      return layout?.range(y, y + 1)[0] ?? 0;
    },
    key,
  };
}
export type Collection<T> = ReturnType<typeof createCollection<T>>;
