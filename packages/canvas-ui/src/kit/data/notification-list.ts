import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { targetSize } from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawGlyphButton,
  drawIconTile,
  drawItemSurface,
  drawLines,
  fontKey,
  hairline,
  textWidth,
  toneColor,
  wrapLines,
  type CollectionStatus,
  type DataIcon,
  type DataTone,
} from "./paint";
import { ageText, dayOf, dayText } from "./time-text";
import { createVirtualList } from "./virtual-list";

export interface NotificationItem {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly at: number;
  readonly read?: boolean;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
  /** Heading used with `groupBy: "group"`. */
  readonly group?: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}
export interface NotificationListProps {
  /** Newest first. Pass a new array when it changes. */
  readonly items: readonly NotificationItem[];
  readonly groupBy?: "day" | "group" | "none";
  readonly now?: number;
  /** Each control exists only when its callback does. */
  readonly onOpen?: (item: NotificationItem) => void;
  readonly onReadChange?: (ids: readonly string[], read: boolean) => void;
  readonly onDismiss?: (item: NotificationItem) => void;
  /** Show arrivals at once instead of behind a count. */
  readonly holdNew?: boolean;
  readonly status?: CollectionStatus;
  readonly onEndReached?: () => void;
  readonly loadingMore?: boolean;
  readonly loadMoreError?: string;
}
type Row =
  | { readonly heading: string; readonly key: string }
  | { readonly item: NotificationItem; readonly key: string };

const PAD = 9;

/** Notifications with an unread filter. Arrivals wait behind a count, and a row
 * read under Unread stays put, so nothing jumps under the pointer. */
export function createNotificationList(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<Row>(ui, id, {
    ...options,
    keepPlace: "scrolled",
  });
  let filter: "all" | "unread" = "all";
  /** Rows kept under Unread after they were read. */
  let kept = new Set<string>();
  /** Newest time already shown. Anything later is held. */
  let seen: number | undefined;
  let built:
    | {
        items: unknown;
        filter: string;
        seen: number | undefined;
        day: number;
        rows: Row[];
      }
    | undefined;

  const setFilter = (next: "all" | "unread") => {
    filter = next;
    kept = new Set();
    built = undefined;
    list.area.scrollTo({ y: 0 });
    ui.invalidate();
  };
  const build = (p: NotificationListProps, now: number) => {
    const rows: Row[] = [];
    let last: string | undefined;
    for (const item of p.items) {
      if (seen !== undefined && item.at > seen) continue;
      if (filter === "unread") {
        if (!item.read) kept.add(item.id);
        else if (!kept.has(item.id)) continue;
      }
      const heading =
        p.groupBy === "none"
          ? undefined
          : p.groupBy === "group"
            ? (item.group ?? "Other")
            : dayText(item.at, now);
      if (heading !== undefined && heading !== last) {
        rows.push({ heading, key: `heading-${heading}` });
        last = heading;
      }
      rows.push({ item, key: item.id });
    }
    return rows;
  };
  const detailLines = (item: NotificationItem, w: number) => {
    if (!item.detail) return [];
    const lines = wrapLines(ui, item.detail, w, 13, "body");
    // Two lines say what happened; opening the row shows the rest.
    return lines.length > 2 ? [lines[0], lines.slice(1).join(" ")] : lines;
  };
  const textLeft = (item: NotificationItem) => (item.icon ? 56 : 20);
  const actionHeight = () => targetSize(ui, 28);

  return {
    area: list.area,
    get filter() {
      return filter;
    },
    setFilter,
    draw(r: Rect, p: NotificationListProps) {
      const now = p.now ?? Date.now();
      let newest = -Infinity,
        unread = 0,
        held = 0;
      for (const item of p.items) {
        newest = Math.max(newest, item.at);
        if (!item.read) unread++;
        if (seen !== undefined && item.at > seen) held++;
      }
      if (
        p.holdNew === false ||
        p.status?.kind === "loading" ||
        (seen === undefined && p.items.length)
      ) {
        if (newest > (seen ?? -Infinity)) seen = newest;
        held = 0;
      }
      const showNew = () => {
        seen = newest;
        built = undefined;
        const first = p.items.find((item) => item.at === newest);
        list.area.scrollTo({ y: 0 });
        if (first) list.focus(first.id);
      };

      // Toolbar: filter, arrivals, mark all read.
      const barH = targetSize(ui, 30);
      let x = r.x;
      for (const value of ["all", "unread"] as const) {
        const label = value === "all" ? "All" : `Unread ${unread || ""}`.trim();
        const w = Math.max(48, textWidth(ui, label, 15) + 26);
        ui.button(
          `${id}-${value}`,
          label,
          { x, y: r.y, w, h: barH },
          () => setFilter(value),
          { variant: "secondary", selected: filter === value },
        );
        x += w + 6;
      }
      if (p.onReadChange) {
        const w = barH + 4;
        drawGlyphButton(
          ui,
          `${id}-read-all`,
          "check",
          "Mark all read",
          { x: r.x + r.w - w, y: r.y, w, h: barH },
          () =>
            p.onReadChange!(
              p.items.filter((i) => !i.read).map((i) => i.id),
              true,
            ),
          { framed: true, disabled: !unread },
        );
      }
      if (held) {
        const label = `${held} new`,
          w = textWidth(ui, label, 15) + 28,
          right = r.x + r.w - (p.onReadChange ? barH + 12 : 0);
        ui.button(
          `${id}-new`,
          label,
          {
            x: Math.max(x, right - w),
            y: r.y,
            w: Math.min(w, right - x),
            h: barH,
          },
          showNew,
          {},
        );
      }

      const day = dayOf(now);
      if (
        built?.items !== p.items ||
        built.filter !== filter ||
        built.seen !== seen ||
        built.day !== day
      )
        built = { items: p.items, filter, seen, day, rows: build(p, now) };
      const box = { x: r.x, y: r.y + barH + 8, w: r.w, h: r.h - barH - 8 };
      list.draw(box, {
        items: built.rows,
        keyOf: (row) => row.key,
        labelOf: (row) => ("heading" in row ? row.heading : row.item.title),
        isHeading: (row) => "heading" in row,
        stickyHeadings: true,
        layoutKey: fontKey(ui) + actionHeight(),
        rowHeight: (row, _i, w) => {
          if ("heading" in row) return 28;
          const { item } = row;
          return Math.max(
            item.icon ? 54 : 0,
            PAD * 2 +
              18 +
              detailLines(item, w - textLeft(item) - 10).length * 18 +
              (item.action ? actionHeight() + 6 : 0),
          );
        },
        mode: "none",
        activateOnClick: true,
        onActivate: (row) => {
          if ("heading" in row) return;
          if (!row.item.read) p.onReadChange?.([row.item.id], true);
          p.onOpen?.(row.item);
        },
        onKey: (e, row) => {
          if ("heading" in row || e.key !== "Delete" || !p.onDismiss)
            return false;
          p.onDismiss(row.item);
          return true;
        },
        hint:
          "Up and Down move. Enter opens" +
          (p.onDismiss ? ". Delete dismisses" : ""),
        describe: (row) =>
          "heading" in row
            ? {}
            : {
                role: "option",
                label: `${row.item.read ? "" : "Unread: "}${row.item.title}`,
                description: [ageText(row.item.at, now), row.item.detail]
                  .filter(Boolean)
                  .join(". "),
              },
        status:
          p.status ??
          (built.rows.length
            ? undefined
            : {
                kind: "empty",
                title:
                  filter === "unread" && p.items.length
                    ? "Nothing unread"
                    : "No notifications",
              }),
        onEndReached: p.onEndReached,
        loadingMore: p.loadingMore,
        loadMoreError: p.loadMoreError,
        render: (row, at, state) => {
          if ("heading" in row) {
            boxText(
              ui,
              row.heading,
              { x: at.x + 6, y: at.y, w: at.w - 12, h: at.h },
              13,
              colors.textSecondary,
            );
            return;
          }
          const { item } = row,
            rowId = `${id}:${item.id}`,
            c = ui.ctx;
          if (!item.read && !state.hovered) {
            c.fillStyle = alpha(colors.primary, 0.07);
            c.fillRect(at.x, at.y, at.w, at.h - 1);
          }
          drawItemSurface(ui, at, state);
          hairline(ui, at.x, at.y + at.h - 1, at.w);
          if (!item.read) {
            c.fillStyle = colors.primary;
            c.beginPath();
            c.arc(at.x + 8, at.y + PAD + 9, 3.5, 0, Math.PI * 2);
            c.fill();
          }
          if (item.icon)
            drawIconTile(
              ui,
              { x: at.x + 17, y: at.y + PAD + 2, w: 30, h: 30 },
              item.icon,
              toneColor(item.tone ?? "primary"),
            );
          const x = at.x + textLeft(item),
            w = at.w - textLeft(item) - 10;
          const size = targetSize(ui, 26);
          const inside = state.hovered || state.focused;
          // Controls take the place of the time while the row is in use.
          const controls: Parameters<typeof drawGlyphButton>[] = [];
          if (p.onDismiss)
            controls.push([
              ui,
              `${rowId}/dismiss`,
              "close",
              `Dismiss ${item.title}`,
              at,
              () => p.onDismiss!(item),
            ]);
          if (p.onReadChange)
            controls.push([
              ui,
              `${rowId}/read`,
              item.read ? "minus" : "check",
              item.read ? "Mark unread" : "Mark read",
              at,
              () => p.onReadChange!([item.id], !item.read),
            ]);
          const always = ui.pointerType === "touch";
          const showControls =
            controls.length &&
            (inside || always || ui.focus.startsWith(`${rowId}/`));
          const age = ageText(item.at, now),
            ageW = textWidth(ui, age, 13);
          const side = Math.max(
            ageW + 4,
            controls.length * (always ? size : 28),
          );
          if (showControls)
            controls.forEach((args, i) => {
              args[4] = {
                x: at.x + at.w - 4 - (i + 1) * size,
                y: at.y + 4,
                w: size - 2,
                h: Math.min(size, at.h - 8),
              };
              drawGlyphButton(...args);
            });
          else
            boxText(
              ui,
              age,
              { x: at.x + at.w - 8 - ageW, y: at.y + PAD, w: ageW + 2, h: 16 },
              13,
              colors.textMuted,
            );
          ui.text(
            item.title,
            x,
            at.y + PAD,
            15,
            item.read ? colors.textSecondary : colors.text,
            w - side,
          );
          const lines = detailLines(item, w);
          drawLines(
            ui,
            lines,
            x,
            at.y + PAD + 20,
            w - (showControls && always ? side : 0),
            13,
            colors.textSecondary,
            "body",
          );
          if (item.action) {
            const h = actionHeight();
            ui.button(
              `${rowId}/action`,
              item.action.label,
              {
                x,
                y: at.y + PAD + 22 + lines.length * 18,
                w: Math.min(w, textWidth(ui, item.action.label, 15) + 30),
                h,
              },
              item.action.run,
              { variant: "secondary" },
            );
          }
        },
      });
    },
  };
}
