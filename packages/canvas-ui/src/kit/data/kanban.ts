import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { createDrag } from "./drag";
import {
  isEnter,
  isSpace,
  prefersReducedMotion,
  targetSize,
} from "./interaction";
import { createItemMenu, type MenuItem } from "./menu";
import {
  alpha,
  badgeWidth,
  boxText,
  colors,
  drawBadge,
  drawDataIcon,
  drawGlyphButton,
  drawHeading,
  drawItemSurface,
  drawLevel,
  drawLines,
  drawPlaceholder,
  drawSpinner,
  fontKey,
  framePath,
  textWidth,
  toneColor,
  wrapLines,
  type DataBadge,
  type DataIcon,
  type DataTone,
  type ItemState,
} from "./paint";
import { createScrollArea } from "./scroll-area";
import { createVirtualList } from "./virtual-list";

export interface KanbanColumn {
  readonly id: string;
  readonly title: string;
  readonly tone?: DataTone;
  /** Refuses cards from other columns once it holds this many. */
  readonly limit?: number;
}
export interface KanbanCard {
  readonly id: string;
  readonly column: string;
  readonly title: string;
  readonly detail?: string;
  readonly meta?: string;
  readonly badge?: DataBadge;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
  readonly level?: number;
  readonly levelTone?: DataTone;
  /** Cannot be moved. */
  readonly locked?: boolean;
  /** A move is being saved. */
  readonly pending?: boolean;
}
export interface KanbanMove {
  readonly id: string;
  readonly to: string;
  /** Place among the column's cards after the move. */
  readonly index: number;
}
export interface KanbanProps {
  readonly columns: readonly KanbanColumn[];
  /** Array order is each column's order. Pass a new array when it changes. */
  readonly cards: readonly KanbanCard[];
  /** Without this the board is read-only. */
  readonly onMove?: (move: KanbanMove) => void;
  /** False, or a reason, refuses a move. Limits are checked already. */
  readonly canMove?: (move: KanbanMove) => boolean | string;
  readonly onOpen?: (card: KanbanCard) => void;
  readonly onAdd?: (column: string) => void;
  readonly loading?: boolean;
}

/** Apply a move to a list of cards. */
export function moveKanbanCard(
  cards: readonly KanbanCard[],
  move: KanbanMove,
): readonly KanbanCard[] {
  const card = cards.find((c) => c.id === move.id);
  if (!card) return cards;
  const rest = cards.filter((c) => c !== card);
  const moved = { ...card, column: move.to };
  let at = rest.length,
    n = 0;
  for (let i = 0; i < rest.length; i++)
    if (rest[i].column === move.to && n++ === move.index) {
      at = i;
      break;
    }
  rest.splice(at, 0, moved);
  return rest;
}

const COLUMN = 236,
  GAP = 12,
  STRIP = 40,
  HEAD = 38;

/** Columns of cards moved by pointer, touch, keyboard or menu. Narrow boards
 * show one column at a time. */
export function createKanban(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const reduced = options.reducedMotion ?? prefersReducedMotion;
  const board = createScrollArea(ui, `${id}-board`, {
    axis: "x",
    label: options.label,
    reducedMotion: reduced,
  });
  const lists = new Map<
    string,
    ReturnType<typeof createVirtualList<KanbanCard>>
  >();
  const listOf = (column: KanbanColumn) => {
    let list = lists.get(column.id);
    if (!list)
      lists.set(
        column.id,
        (list = createVirtualList<KanbanCard>(ui, `${id}/${column.id}`, {
          label: `${options.label}, ${column.title}`,
          reducedMotion: reduced,
          shade: true,
        })),
      );
    return list;
  };
  const drag = createDrag<string>(ui, {
    area: () => [board, ...[...lists.values()].map((l) => l.area)],
  });
  const menu = createItemMenu(ui, `${id}-menu`);
  const collapsed = new Set<string>();
  let shown = 0;
  let lifted:
    { id: string; column: string; index: number; focus: string } | undefined;
  /** A refused keyboard or menu move, shown in the column's heading. */
  let refusal: { column: string; text: string; at: number } | undefined;
  let columnRects: { column: KanbanColumn; r: Rect; strip: boolean }[] = [];
  let cache:
    | { cards: unknown; columns: unknown; by: Map<string, KanbanCard[]> }
    | undefined;
  let latest: KanbanProps | undefined;
  let over: { column: string; index: number } | undefined;

  const cardsIn = (column: string) => cache?.by.get(column) ?? [];
  const place = (card: string) => {
    for (const [column, cards] of cache?.by ?? []) {
      const index = cards.findIndex((c) => c.id === card);
      if (index >= 0) return { column, index, card: cards[index] };
    }
  };
  const check = (p: KanbanProps, move: KanbanMove): string | undefined => {
    const from = place(move.id);
    const column = p.columns.find((c) => c.id === move.to);
    if (!from || !column) return "Not possible";
    if (
      column.limit !== undefined &&
      from.column !== column.id &&
      cardsIn(column.id).length >= column.limit
    )
      return `${column.title} is full (${column.limit})`;
    const answer = p.canMove?.(move) ?? true;
    return answer === true
      ? undefined
      : answer === false
        ? "Not possible"
        : answer;
  };
  const tryMove = (p: KanbanProps, move: KanbanMove, follow: boolean) => {
    const from = place(move.id);
    if (!from || (from.column === move.to && from.index === move.index))
      return false;
    const reason = check(p, move);
    if (reason) {
      refusal = { column: move.to, text: reason, at: performance.now() };
      ui.invalidate();
      return false;
    }
    refusal = undefined;
    p.onMove!(move);
    if (follow) focusCard(p, move.to, move.id);
    return true;
  };
  const focusCard = (p: KanbanProps, column: string, card?: string) => {
    const i = p.columns.findIndex((c) => c.id === column);
    if (i < 0) return;
    shown = i;
    collapsed.delete(column);
    listOf(p.columns[i]).focus(card);
    const r = columnRects.find((c) => c.column.id === column)?.r;
    if (r)
      board.scrollIntoView({ ...r, x: r.x - board.viewport.x + board.x }, 4);
  };
  const moveMenu = (p: KanbanProps, card: KanbanCard, at: Rect) =>
    menu.open(at, () => {
      const from = place(card.id);
      if (!from) return [];
      const items: MenuItem[] = p.columns
        .filter((c) => c.id !== from.column)
        .map((c) => {
          const move = { id: card.id, to: c.id, index: cardsIn(c.id).length };
          const reason = check(p, move);
          return {
            id: c.id,
            label: `Move to ${c.title}`,
            detail: reason
              ? c.limit !== undefined && cardsIn(c.id).length >= c.limit
                ? "Full"
                : reason
              : undefined,
            disabled: !!reason,
            run: () => tryMove(p, move, true),
          };
        });
      const last = cardsIn(from.column).length - 1;
      items.push(
        {
          id: "up",
          label: "Move up",
          glyph: "up",
          divided: true,
          disabled: from.index === 0,
          run: () =>
            tryMove(
              p,
              { id: card.id, to: from.column, index: from.index - 1 },
              true,
            ),
        },
        {
          id: "down",
          label: "Move down",
          glyph: "down",
          disabled: from.index === last,
          run: () =>
            tryMove(
              p,
              { id: card.id, to: from.column, index: from.index + 1 },
              true,
            ),
        },
      );
      return items;
    });

  const cardLines = (card: KanbanCard, w: number) => {
    const lines = wrapLines(
      ui,
      card.title,
      w - 24 - (card.icon ? 22 : 0) - (latest?.onMove ? 22 : 0),
      15,
    );
    return lines.length > 2 ? [lines[0], lines.slice(1).join(" ")] : lines;
  };
  const cardHeight = (card: KanbanCard, w: number) =>
    18 +
    cardLines(card, w).length * 19 +
    (card.detail ? 21 : 0) +
    (card.badge || card.meta ? 25 : 0) +
    (card.level === undefined ? 0 : 10);
  const drawCard = (
    card: KanbanCard,
    r: Rect,
    state: ItemState,
    rowId: string,
  ) => {
    const isLifted = lifted?.id === card.id,
      dragged = drag.active?.payload === card.id;
    const c = ui.ctx;
    c.save();
    if (dragged) c.globalAlpha = 0.35;
    drawItemSurface(
      ui,
      r,
      { ...state, selected: isLifted, focused: state.focused && !isLifted },
      { card: true, tone: card.tone },
    );
    const x = r.x + 12,
      w = r.w - 24,
      icon = card.icon ? 22 : 0;
    if (card.icon)
      drawDataIcon(ui, { x, y: r.y + 10, w: 16, h: 16 }, card.icon);
    const lines = cardLines(card, r.w);
    drawLines(
      ui,
      lines,
      x + icon,
      r.y + 10,
      w - icon - (latest?.onMove ? 22 : 0),
      15,
      colors.text,
      "label",
      19,
    );
    let y = r.y + 10 + lines.length * 19;
    if (card.detail) {
      ui.text(card.detail, x, y + 3, 13, colors.textSecondary, w);
      y += 21;
    }
    if (card.badge || card.meta) {
      const bw = card.badge ? Math.min(w * 0.6, badgeWidth(ui, card.badge)) : 0;
      if (card.badge) drawBadge(ui, x, y + 2, card.badge, { max: bw });
      if (card.meta)
        boxText(
          ui,
          card.meta,
          { x: x + bw + 6, y: y + 2, w: w - bw - 6, h: 19 },
          13,
          colors.textMuted,
          "end",
        );
      y += 25;
    }
    if (card.level !== undefined)
      drawLevel(
        ui,
        { x, y: r.y + r.h - 11, w, h: 4 },
        card.level,
        card.levelTone,
      );
    c.restore();
    const at = {
      x: r.x + r.w - targetSize(ui, 26) - 4,
      y: r.y + 4,
      w: targetSize(ui, 26),
      h: Math.min(targetSize(ui, 26), r.h - 8),
    };
    if (card.pending) drawSpinner(ui, at.x + 5, at.y + 5, 15);
    else if (latest?.onMove && !card.locked) {
      const menuId = `${rowId}/move`;
      if (
        state.hovered ||
        state.focused ||
        ui.focus === menuId ||
        ui.pointerType === "touch"
      )
        drawGlyphButton(ui, menuId, "more", `Move ${card.title}`, at, () =>
          moveMenu(latest!, card, at),
        );
    }
  };

  function drawColumn(
    p: KanbanProps,
    column: KanbanColumn,
    index: number,
    r: Rect,
    single: boolean,
  ) {
    const c = ui.ctx;
    const cards = cardsIn(column.id);
    const full = column.limit !== undefined && cards.length >= column.limit;
    const target = over?.column === column.id && !!drag.active;
    const refused = target && drag.over?.refused;
    const count =
      column.limit === undefined
        ? String(cards.length)
        : `${cards.length} / ${column.limit}`;
    const strip = !single && collapsed.has(column.id);
    columnRects.push({ column, r, strip });
    c.save();
    framePath(ui, r, 0.5, 8);
    c.fillStyle =
      target && !refused
        ? alpha(colors.primary, 0.12)
        : alpha(colors.input, 0.5);
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = target
      ? refused
        ? colors.danger
        : colors.primary
      : alpha(colors.border, 0.4);
    c.stroke();
    c.restore();
    if (strip) {
      const toggle = `${id}-${column.id}-expand`;
      drawGlyphButton(
        ui,
        toggle,
        "right",
        `Expand ${column.title}, ${cards.length} cards`,
        { x: r.x + 5, y: r.y + 5, w: r.w - 10, h: 30 },
        () => {
          collapsed.delete(column.id);
        },
        { expanded: false },
      );
      boxText(
        ui,
        count,
        { x: r.x + 3, y: r.y + 38, w: r.w - 6, h: 20 },
        13,
        full ? colors.warning : colors.textSecondary,
        "center",
      );
      c.save();
      c.translate(r.x + r.w / 2 - 7, r.y + 70);
      c.rotate(Math.PI / 2);
      drawHeading(ui, column.title, 0, -14, r.h - 80, 13, colors.textSecondary);
      c.restore();
      return;
    }
    // Heading: name, count, collapse.
    if (!single) {
      let right = r.x + r.w - 6;
      const size = targetSize(ui, 26);
      right -= size;
      drawGlyphButton(
        ui,
        `${id}-${column.id}-collapse`,
        "left",
        `Collapse ${column.title}`,
        {
          x: right,
          y: r.y + (HEAD - Math.min(size, 34)) / 2,
          w: size,
          h: Math.min(size, 34),
        },
        () => {
          collapsed.add(column.id);
        },
        { expanded: true },
      );
      const cw = textWidth(ui, count, 14) + 4;
      right -= cw + 4;
      boxText(
        ui,
        count,
        { x: right, y: r.y, w: cw, h: HEAD },
        14,
        full ? colors.warning : colors.textSecondary,
        "end",
      );
      c.fillStyle = toneColor(column.tone ?? "primary");
      c.fillRect(r.x + 10, r.y + 12, 3, 14);
      drawHeading(
        ui,
        column.title,
        r.x + 19,
        r.y + 12,
        right - r.x - 27,
        14,
        colors.text,
      );
    }
    const top = single ? 6 : HEAD;
    const note =
      refusal?.column === column.id && performance.now() - refusal.at < 4000
        ? refusal.text
        : undefined;
    if (note) {
      boxText(
        ui,
        note,
        { x: r.x + 10, y: r.y + top - 4, w: r.w - 20, h: 18 },
        13,
        colors.warning,
      );
      ui.invalidate();
    }
    const noteH = note ? 18 : 0;
    const addH = p.onAdd ? targetSize(ui, 32) + 6 : 0;
    const box = {
      x: r.x + 7,
      y: r.y + top + noteH,
      w: r.w - 14,
      h: r.h - top - noteH - addH - 5,
    };
    if (p.loading) {
      for (let i = 0; i < 3 && (i + 1) * 74 < box.h; i++) {
        const at = { x: box.x, y: box.y + i * 80, w: box.w, h: 72 };
        drawItemSurface(ui, at, { disabled: true }, { card: true });
        drawPlaceholder(
          ui,
          { x: at.x + 12, y: at.y + 10, w: at.w - 24, h: 18 },
          index * 3 + i,
        );
        drawPlaceholder(
          ui,
          { x: at.x + 12, y: at.y + 34, w: at.w - 60, h: 18 },
          index + i,
        );
      }
      return;
    }
    const list = listOf(column);
    if (target && drag.active) {
      // The gap nearest the pointer, among the cards that would remain.
      const content = ui.pointerPosition().y - box.y + list.area.y;
      let n = 0;
      for (const card of cards) {
        if (card.id === drag.active.payload) continue;
        const at = list.itemRect(card.id);
        if (at && content > at.y + at.h / 2) n++;
        else break;
      }
      over!.index = n;
      const move = { id: drag.active.payload, to: column.id, index: n };
      drag.over = {
        key: column.id,
        place: "inside",
        refused: check(p, move),
      };
    }
    if (!cards.length)
      boxText(
        ui,
        "No cards",
        { x: box.x, y: box.y + 8, w: box.w, h: 20 },
        13,
        colors.textMuted,
        "center",
      );
    else
      list.draw(box, {
        items: cards,
        gap: 7,
        keyOf: (card) => card.id,
        labelOf: (card) => card.title,
        layoutKey: fontKey(ui),
        rowHeight: (card, _i, w) => cardHeight(card, w),
        mode: "none",
        onActivate: p.onOpen,
        hint: lifted
          ? "Arrow keys move the card. Space drops it. Escape puts it back"
          : `Arrow keys move.${p.onMove ? " Space lifts the card." : ""}${p.onOpen ? " Enter opens" : ""}`,
        describe: (card) => ({
          role: "card",
          description: [
            card.badge?.label,
            card.detail,
            card.meta,
            `${column.title}, ${count}`,
          ]
            .filter(Boolean)
            .join(". "),
          valueText: lifted?.id === card.id ? "lifted" : undefined,
          pending: card.pending,
        }),
        onContext: p.onMove && ((card, _i, at) => moveMenu(p, card, at)),
        render: (card, at, state) =>
          drawCard(card, at, state, `${id}/${column.id}:${card.id}`),
        decorate: (hit, card) => {
          if (!p.onMove || card.locked || card.pending) return;
          drag.attach(hit, {
            payload: () => card.id,
            label: () => card.title,
            area: list.area,
            drop: () => {
              if (over)
                tryMove(
                  latest!,
                  { id: card.id, to: over.column, index: over.index },
                  false,
                );
              over = undefined;
            },
          });
        },
        onKey: (e, card, i) => {
          const dx =
            e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          const dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (lifted?.id === card.id) {
            if (dx) {
              const to = p.columns[index + dx];
              if (to)
                tryMove(
                  p,
                  {
                    id: card.id,
                    to: to.id,
                    index: Math.min(i, cardsIn(to.id).length),
                  },
                  true,
                );
              return true;
            }
            if (dy) {
              if (i + dy >= 0 && i + dy < cards.length)
                tryMove(p, { id: card.id, to: column.id, index: i + dy }, true);
              return true;
            }
            if (e.key === "Escape") {
              const back = lifted;
              lifted = undefined;
              if (back.column !== column.id || back.index !== i) {
                p.onMove!({
                  id: card.id,
                  to: back.column,
                  index: back.index,
                });
                focusCard(p, back.column, card.id);
              }
              return true;
            }
            if ((isSpace(e) || isEnter(e)) && !e.repeat) lifted = undefined;
            return true;
          }
          if (dx) {
            // Skip empty columns: they have nothing to focus.
            for (let n = index + dx; p.columns[n]; n += dx) {
              const next = cardsIn(p.columns[n].id);
              if (!next.length) continue;
              focusCard(
                p,
                p.columns[n].id,
                next[Math.min(i, next.length - 1)].id,
              );
              return true;
            }
            return false;
          }
          if (
            isSpace(e) &&
            !e.repeat &&
            p.onMove &&
            !card.locked &&
            !card.pending
          ) {
            lifted = {
              id: card.id,
              column: column.id,
              index: i,
              focus: list.focusId,
            };
            return true;
          }
          return false;
        },
      });
    if (target && !drag.over?.refused && drag.active) {
      const others = cards.filter((card) => card.id !== drag.active!.payload);
      const next = others[over!.index],
        before = others[over!.index - 1];
      const at = next
        ? (list.itemRect(next.id)?.y ?? 0) - 4
        : before
          ? (() => {
              const b = list.itemRect(before.id);
              return b ? b.y + b.h + 3 : 0;
            })()
          : 0;
      const y = box.y + at - (cards.length ? list.area.y : 0);
      if (y >= box.y - 5 && y <= box.y + box.h) {
        c.fillStyle = colors.primary;
        c.fillRect(box.x, y - 1, box.w, 3);
      }
    }
    if (p.onAdd)
      ui.button(
        `${id}-${column.id}-add`,
        "Add",
        { x: box.x, y: r.y + r.h - addH, w: box.w, h: addH - 6 },
        () => p.onAdd!(column.id),
        {
          variant: "ghost",
          disabled: full,
          description: `Add to ${column.title}`,
        },
      );
  }

  return {
    /** Card held from the keyboard. */
    get lifted() {
      return lifted?.id;
    },
    focus: (column: string, card?: string) => {
      if (latest) focusCard(latest, column, card);
    },
    draw(r: Rect, p: KanbanProps) {
      latest = p;
      if (cache?.cards !== p.cards || cache.columns !== p.columns) {
        const by = new Map<string, KanbanCard[]>(
          p.columns.map((c) => [c.id, []]),
        );
        for (const card of p.cards) by.get(card.column)?.push(card);
        cache = { cards: p.cards, columns: p.columns, by };
      }
      if (lifted) {
        const at = place(lifted.id);
        const list = at && lists.get(at.column);
        // Leaving the board drops the card where it is.
        if (!list || ui.focus !== list.focusId) lifted = undefined;
      }
      over = undefined;
      if (drag.active) {
        drag.over = undefined;
        const { x, y } = ui.pointerPosition();
        const at = columnRects.find(
          ({ r: c }) =>
            x >= c.x - GAP / 2 &&
            x < c.x + c.w + GAP / 2 &&
            y >= c.y &&
            y < c.y + c.h,
        );
        if (at) {
          over = {
            column: at.column.id,
            index: cardsIn(at.column.id).filter(
              (card) => card.id !== drag.active!.payload,
            ).length,
          };
          // Known before the column paints, which then shows the refusal.
          drag.over = {
            key: at.column.id,
            place: "inside",
            refused: check(p, {
              id: drag.active.payload,
              to: at.column.id,
              index: over.index,
            }),
          };
        }
      }
      columnRects = [];
      if (r.w < COLUMN * 2 + GAP && p.columns.length > 1) {
        // One column with a switcher.
        shown = Math.max(0, Math.min(shown, p.columns.length - 1));
        const h = targetSize(ui, 36);
        const go = (by: number) => {
          shown = (shown + by + p.columns.length) % p.columns.length;
        };
        drawGlyphButton(
          ui,
          `${id}-previous`,
          "left",
          "Previous column",
          { x: r.x, y: r.y, w: h, h },
          () => go(-1),
          { framed: true, disabled: shown === 0 },
        );
        drawGlyphButton(
          ui,
          `${id}-next`,
          "right",
          "Next column",
          { x: r.x + r.w - h, y: r.y, w: h, h },
          () => go(1),
          { framed: true, disabled: shown === p.columns.length - 1 },
        );
        const current = p.columns[shown];
        const picker = { x: r.x + h + 6, y: r.y, w: r.w - h * 2 - 12, h };
        const n = cardsIn(current.id).length;
        ui.button(
          `${id}-column`,
          `${current.title}  ${n}${current.limit === undefined ? "" : ` / ${current.limit}`}`,
          picker,
          () =>
            menu.open(picker, () =>
              p.columns.map((c, i) => ({
                id: c.id,
                label: c.title,
                detail: String(cardsIn(c.id).length),
                glyph: i === shown ? "check" : undefined,
                run: () => {
                  shown = i;
                },
              })),
            ),
          { variant: "secondary", description: "Choose a column" },
        );
        drawColumn(
          p,
          current,
          shown,
          { x: r.x, y: r.y + h + 8, w: r.w, h: r.h - h - 8 },
          true,
        );
      } else {
        const strips = p.columns.filter((c) => collapsed.has(c.id)).length;
        const wide = p.columns.length - strips;
        const w = wide
          ? Math.max(
              COLUMN,
              Math.min(
                340,
                (r.w - strips * STRIP - GAP * (p.columns.length - 1)) / wide,
              ),
            )
          : 0;
        const total = wide * w + strips * STRIP + GAP * (p.columns.length - 1);
        board.draw(
          r,
          (view) => {
            let x = view.x;
            p.columns.forEach((column, i) => {
              const cw = collapsed.has(column.id) ? STRIP : w;
              const box = { x, y: view.y, w: cw, h: view.viewport.h };
              drawColumn(p, column, i, box, false);
              x += cw + GAP;
            });
          },
          { w: total, h: r.h },
        );
      }
      drag.draw();
      menu.draw();
    },
  };
}
