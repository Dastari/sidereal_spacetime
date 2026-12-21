import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  colors,
  drawDataIcon,
  drawItemSurface,
  drawLines,
  fontKey,
  framePath,
  textWidth,
  toneColor,
  wrapLines,
  type CollectionStatus,
  type DataIcon,
  type DataTone,
} from "./paint";
import { ageText } from "./time-text";
import { createVirtualList } from "./virtual-list";

export interface FeedEvent {
  readonly id: string;
  readonly text: string;
  readonly detail?: string;
  /** Epoch milliseconds, shown as an age. */
  readonly at?: number;
  /** Shown instead of the age, such as a ship clock. */
  readonly time?: string;
  readonly icon?: DataIcon;
  /** Set only when the event has a state. */
  readonly tone?: DataTone;
  /** Marks an arrival until the host clears it. */
  readonly isNew?: boolean;
  /** One level of follow-up events. */
  readonly children?: readonly FeedEvent[];
}
export interface ActivityFeedProps {
  /** Pass a new array when events change. */
  readonly events: readonly FeedEvent[];
  /** A timeline joins the markers with a rail. */
  readonly variant?: "feed" | "timeline";
  readonly order?: "given" | "newest" | "oldest";
  /** Current time for ages. Defaults to the clock. */
  readonly now?: number;
  /** With this the feed can be selected from. */
  readonly onSelect?: (id: string) => void;
  readonly selected?: string;
  readonly status?: CollectionStatus;
  readonly onEndReached?: () => void;
  readonly loadingMore?: boolean;
  readonly loadMoreError?: string;
}

interface FeedRow {
  readonly event: FeedEvent;
  readonly depth: 0 | 1;
  readonly first: boolean;
  readonly last: boolean;
  /** The parent's rail runs on beside a follow-up. */
  readonly rail: boolean;
}
const sorted = (
  events: readonly FeedEvent[],
  order: ActivityFeedProps["order"],
) => {
  if (!order || order === "given") return events;
  const sign = order === "newest" ? -1 : 1;
  return [...events].sort((a, b) =>
    a.at === undefined || b.at === undefined
      ? Number(a.at === undefined) - Number(b.at === undefined)
      : sign * (a.at - b.at),
  );
};
export function feedRows(
  events: readonly FeedEvent[],
  order: ActivityFeedProps["order"] = "given",
): FeedRow[] {
  const top = sorted(events, order);
  return top.flatMap((event, i) => {
    const last = i === top.length - 1;
    const children = sorted(event.children ?? [], order);
    return [
      { event, depth: 0 as const, first: i === 0, last, rail: false },
      ...children.map((child, n) => ({
        event: child,
        depth: 1 as const,
        first: n === 0,
        last: n === children.length - 1,
        rail: !last,
      })),
    ];
  });
}

const PAD = 9,
  MARK = 28,
  INDENT = 30;

/** Time-stamped events, newest or oldest first, virtualised for long logs. */
export function createActivityFeed(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<FeedRow>(ui, id, {
    ...options,
    keepPlace: "scrolled",
  });
  let cache:
    { events: unknown; order: unknown; rows: readonly FeedRow[] } | undefined;
  const left = (row: FeedRow) => MARK + 10 + (row.depth ? INDENT : 0);
  const lines = (row: FeedRow, w: number, time: number) => ({
    text: wrapLines(ui, row.event.text, w - left(row) - time - 8, 15),
    detail: row.event.detail
      ? wrapLines(ui, row.event.detail, w - left(row) - 10, 13, "body")
      : [],
  });
  // Ages change width as they tick, so rows keep room for the longest one.
  const timeWidth = (row: FeedRow) =>
    row.event.time
      ? textWidth(ui, row.event.time, 13) + 10
      : row.event.at === undefined
        ? 0
        : 54;
  return {
    area: list.area,
    reveal: list.reveal,
    focus: list.focus,
    draw(r: Rect, p: ActivityFeedProps) {
      if (cache?.events !== p.events || cache.order !== p.order)
        cache = {
          events: p.events,
          order: p.order,
          rows: feedRows(p.events, p.order),
        };
      const now = p.now ?? Date.now();
      const timeline = p.variant === "timeline";
      list.draw(r, {
        items: cache.rows,
        keyOf: (row) => row.event.id,
        labelOf: (row) => row.event.text,
        describe: ({ event }) => ({
          role: p.onSelect ? "option" : "region",
          label: `${event.isNew ? "New: " : ""}${event.text}`,
          description: [
            event.time ??
              (event.at !== undefined ? ageText(event.at, now) : ""),
            event.detail,
          ]
            .filter(Boolean)
            .join(". "),
        }),
        hint: p.onSelect
          ? "Up and Down move. Space selects"
          : "Up and Down move",
        layoutKey: fontKey(ui),
        rowHeight: (row, _i, w) => {
          const { text, detail } = lines(row, w, timeWidth(row));
          return (
            PAD * 2 +
            text.length * 20 -
            4 +
            (detail.length ? detail.length * 18 + 3 : 0)
          );
        },
        mode: p.onSelect ? "single" : "none",
        selected: p.selected === undefined ? undefined : new Set([p.selected]),
        onSelect: p.onSelect && ((_next, key) => p.onSelect!(key)),
        status:
          p.status ??
          (p.events.length
            ? undefined
            : { kind: "empty", title: "No activity" }),
        onEndReached: p.onEndReached,
        loadingMore: p.loadingMore,
        loadMoreError: p.loadMoreError,
        render: (row, box, state) => {
          const { event } = row,
            c = ui.ctx;
          if (p.onSelect || state.focused)
            drawItemSurface(
              ui,
              box,
              p.onSelect ? state : { focused: state.focused },
            );
          if (event.isNew && !state.selected) {
            c.fillStyle = alpha(colors.primary, 0.1);
            c.fillRect(box.x, box.y, box.w, box.h);
            c.fillStyle = colors.primary;
            c.fillRect(box.x, box.y + 6, 3, box.h - 12);
          }
          const x0 = box.x + 6 + MARK / 2,
            x = x0 + (row.depth ? INDENT : 0),
            y = box.y + PAD + 7;
          const tone = toneColor(event.tone ?? "primary");
          const half = event.icon ? 13 : 5;
          if (timeline) {
            c.fillStyle = alpha(colors.border, 0.75);
            const bottom = box.y + box.h;
            if (row.rail) c.fillRect(x0 - 0.5, box.y, 1, box.h);
            // A follow-up's rail starts at its parent's text, not its marker.
            if (!row.first || row.depth)
              c.fillRect(x - 0.5, box.y, 1, y - half - 3 - box.y);
            if (!row.last)
              c.fillRect(x - 0.5, y + half + 3, 1, bottom - y - half - 3);
          }
          if (event.icon) {
            const tile = { x: x - 12, y: y - 12, w: 24, h: 24 };
            c.save();
            framePath(ui, tile, 0.5, 5);
            c.fillStyle = alpha(event.tone ? tone : colors.input, 0.2);
            c.fill();
            c.strokeStyle = alpha(tone, 0.6);
            c.lineWidth = 1;
            c.stroke();
            c.restore();
            drawDataIcon(
              ui,
              { x: x - 7, y: y - 7, w: 14, h: 14 },
              event.icon,
              tone,
            );
          } else {
            c.save();
            c.beginPath();
            c.arc(x, y, 3.5, 0, Math.PI * 2);
            c.fillStyle = event.tone ? tone : colors.input;
            c.fill();
            c.strokeStyle = tone;
            c.lineWidth = 1.5;
            c.stroke();
            c.restore();
          }
          const tw = timeWidth(row),
            tx = box.x + left(row),
            w = box.w - left(row);
          const wrapped = lines(row, box.w, tw);
          drawLines(ui, wrapped.text, tx, box.y + PAD, w - tw - 8, 15);
          if (wrapped.detail.length)
            drawLines(
              ui,
              wrapped.detail,
              tx,
              box.y + PAD + wrapped.text.length * 20,
              w - 10,
              13,
              colors.textSecondary,
              "body",
            );
          if (tw) {
            c.textAlign = "right";
            ui.text(
              event.time ?? ageText(event.at!, now),
              box.x + box.w - 6,
              box.y + PAD + 1,
              13,
              colors.textMuted,
              tw,
            );
            c.textAlign = "left";
          }
        },
      });
    },
  };
}
