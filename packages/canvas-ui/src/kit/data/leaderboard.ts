import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  alpha,
  boxText,
  colors,
  drawGlyph,
  drawIconTile,
  drawItemSurface,
  drawLevel,
  hairline,
  textWidth,
  toneColor,
  type CollectionStatus,
  type DataIcon,
  type DataTone,
  type ItemState,
} from "./paint";
import { createVirtualList } from "./virtual-list";

export interface LeaderboardEntry {
  readonly id: string;
  /** Rows with the same rank are ties. */
  readonly rank: number;
  readonly name: string;
  readonly detail?: string;
  readonly score: number;
  readonly scoreText?: string;
  /** Places gained since the last update; negative for places lost. */
  readonly moved?: number;
  readonly icon?: DataIcon;
}
export interface LeaderboardProps {
  /** In rank order. Pass a new array when it changes. */
  readonly entries: readonly LeaderboardEntry[];
  /** The player's own row, kept in view while the list scrolls past it. */
  readonly own?: string;
  readonly selected?: string;
  readonly onSelect?: (id: string) => void;
  readonly status?: CollectionStatus;
  readonly onEndReached?: () => void;
  readonly loadingMore?: boolean;
}

const ROW = 46;
const medal: Record<number, DataTone> = { 1: "warning", 2: "primary" };

/** Ranked entries with movement and a bar scaled to the leader. */
export function createLeaderboard(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<LeaderboardEntry>(ui, id, options);
  let cache: { entries: unknown; top: number; rankW: number } | undefined;

  const row = (
    entry: LeaderboardEntry,
    r: Rect,
    state: ItemState,
    own: boolean,
  ) => {
    const c = ui.ctx;
    if (own && !state.selected) {
      c.fillStyle = alpha(colors.primary, 0.12);
      c.fillRect(r.x, r.y, r.w, r.h - 1);
    }
    drawItemSurface(ui, r, state, { tone: own ? "primary" : undefined });
    if (!state.selected) hairline(ui, r.x, r.y + r.h - 1, r.w);
    let x = r.x + 10;
    const rankW = cache!.rankW;
    boxText(
      ui,
      String(entry.rank),
      { x, y: r.y, w: rankW, h: r.h },
      entry.rank <= 3 ? 19 : 15,
      medal[entry.rank]
        ? toneColor(medal[entry.rank])
        : entry.rank === 3
          ? colors.text
          : colors.textSecondary,
      "center",
    );
    x += rankW + 6;
    // Movement keeps its space, so names line up.
    if (entry.moved !== undefined) {
      const tone =
        entry.moved > 0
          ? colors.success
          : entry.moved < 0
            ? colors.danger
            : colors.textMuted;
      drawGlyph(
        ui,
        { x, y: r.y, w: 11, h: r.h },
        entry.moved > 0 ? "up" : entry.moved < 0 ? "down" : "minus",
        tone,
      );
      if (entry.moved)
        boxText(
          ui,
          String(Math.abs(entry.moved)),
          { x: x + 13, y: r.y, w: 17, h: r.h },
          12,
          tone,
        );
    }
    x += 34;
    if (entry.icon && r.w > 300) {
      drawIconTile(ui, { x, y: r.y + 8, w: 30, h: 30 }, entry.icon);
      x += 40;
    }
    const score = entry.scoreText ?? entry.score.toLocaleString("en-AU");
    const right = r.x + r.w - 10,
      sw = Math.min((right - x) * 0.45, textWidth(ui, score, 16) + 2);
    const bar = r.w >= 460 ? Math.min(160, r.w * 0.22) : 0;
    const w = right - sw - 12 - (bar ? bar + 14 : 0) - x;
    const label = own ? `${entry.name} (you)` : entry.name;
    boxText(
      ui,
      label,
      { x, y: entry.detail ? r.y + 5 : r.y, w, h: entry.detail ? 20 : r.h },
      15,
    );
    if (entry.detail)
      boxText(
        ui,
        entry.detail,
        { x, y: r.y + 24, w, h: 16 },
        12,
        colors.textMuted,
      );
    if (bar)
      drawLevel(
        ui,
        { x: right - sw - 12 - bar, y: r.y + r.h / 2 - 3, w: bar, h: 5 },
        cache!.top ? entry.score / cache!.top : 0,
        own ? "primary" : "muted",
      );
    boxText(
      ui,
      score,
      { x: right - sw, y: r.y, w: sw, h: r.h },
      16,
      colors.text,
      "end",
    );
  };

  return {
    area: list.area,
    reveal: list.reveal,
    focus: list.focus,
    draw(r: Rect, p: LeaderboardProps) {
      if (cache?.entries !== p.entries) {
        let top = 0,
          rank = 0;
        for (const e of p.entries) {
          top = Math.max(top, e.score);
          rank = Math.max(rank, e.rank);
        }
        cache = {
          entries: p.entries,
          top,
          rankW: Math.max(26, textWidth(ui, String(rank), 15) + 6),
        };
      }
      list.draw(r, {
        items: p.entries,
        rowHeight: ROW,
        keyOf: (e) => e.id,
        labelOf: (e) => e.name,
        mode: p.onSelect ? "single" : "none",
        selected: p.selected === undefined ? undefined : new Set([p.selected]),
        onSelect: p.onSelect && ((_next, key) => p.onSelect!(key)),
        status:
          p.status ??
          (p.entries.length
            ? undefined
            : { kind: "empty", title: "No results yet" }),
        onEndReached: p.onEndReached,
        loadingMore: p.loadingMore,
        describe: (e) => ({
          label: `${e.rank}. ${e.name}`,
          valueText: e.scoreText ?? String(e.score),
          description: e.moved
            ? `${e.moved > 0 ? "Up" : "Down"} ${Math.abs(e.moved)}`
            : undefined,
        }),
        render: (e, box, state) => row(e, box, state, e.id === p.own),
      });
      const own = p.status
        ? -1
        : p.entries.findIndex((entry) => entry.id === p.own);
      if (own < 0) return;
      const v = list.area.viewport,
        y = v.y - list.area.y + own * ROW;
      if (y + ROW > v.y + 1 && y < v.y + v.h - 1 && y >= v.y - ROW / 2) {
        if (y + ROW <= v.y + v.h + ROW / 2) return;
      }
      const box = {
        x: v.x,
        y: y < v.y ? v.y : v.y + v.h - ROW,
        w: v.w,
        h: ROW,
      };
      const pinned = `${id}-own`;
      ui.ctx.fillStyle = colors.panel;
      ui.ctx.fillRect(box.x, box.y, box.w, box.h);
      row(p.entries[own], box, { hovered: ui.hover === pinned }, true);
      ui.ctx.fillStyle = alpha(colors.primary, 0.6);
      ui.ctx.fillRect(box.x, y < v.y ? box.y + box.h - 1 : box.y, box.w, 1);
      ui.hits.push({
        id: pinned,
        rect: box,
        label: "Go to your place",
        skipTab: true,
        a11y: { role: "button", label: "Go to your place" },
        action: () => list.focus(p.own),
      });
    },
  };
}
