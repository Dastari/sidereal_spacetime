import { drawIconButton } from "./kit/display/button";
import { drawIcon } from "./kit/display/icon";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import {
  drawSlot,
  slotGrid,
  slotGrab,
  snapSlot,
  slotTone,
  wireSlotDrag,
} from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

export interface PlannedSlot {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  turns: number;
  fixed?: boolean;
  blocked?: boolean;
}
export interface SlotPlan {
  id: string;
  columns: number;
  rows: number;
  items: PlannedSlot[];
  selected: string;
  disabled?: boolean;
  select(id: string): void;
  move(id: string, x: number, y: number): void;
}
type Grab = { id: string; fx: number; fy: number };
const states = new WeakMap<
  CanvasUI,
  Map<string, { left: number; selected?: string; grab?: Grab }>
>();
function dimensions(width: number, p: SlotPlan, phone: boolean) {
  const cell = phone
    ? 52
    : Math.min(
        26,
        Math.max(1, Math.floor(240 / p.rows)),
        Math.max(18, Math.floor(width / p.columns)),
      );
  const columns = Math.min(p.columns, Math.max(1, Math.floor(width / cell)));
  return { cell, columns, paged: columns < p.columns };
}
export function slotPlanHeight(width: number, p: SlotPlan, phone = false) {
  const { cell, paged } = dimensions(width, p, phone);
  return p.rows * cell + (paged ? 52 : 0) + 10;
}
/** A view of storage slots before committing a move. Only a planned stack can
 * be dragged. Fixed stacks never participate in inventory transfers. */
export function drawSlotPlan(ui: CanvasUI, r: Rect, p: SlotPlan) {
  const { cell, columns, paged } = dimensions(r.w, p, !!ui.phone);
  let cache = states.get(ui);
  if (!cache) states.set(ui, (cache = new Map()));
  const state = cache.get(p.id) ?? { left: 0 };
  cache.set(p.id, state);
  const selected = p.items.find((i) => i.id === p.selected && !i.fixed);
  const limit = p.columns - columns;
  const pan = (x: number) => Math.min(limit, Math.max(0, Math.round(x)));
  if (state.selected !== p.selected) {
    state.selected = p.selected;
    if (selected && !state.grab)
      state.left = pan(selected.x + (selected.w - columns) / 2);
  }
  state.left = pan(state.left);
  const left = state.left;
  const layout = slotGrid(
    { x: r.x + (r.w - columns * cell) / 2, y: r.y },
    { width: cell, columns, rows: p.rows },
  );
  if (paged) {
    const top = r.y + p.rows * cell + 4;
    for (const dir of [-1, 1]) {
      const next = pan(left + dir * Math.max(1, columns - 3));
      drawIconButton(
        ui,
        p.id + "-pan-" + dir,
        dir < 0 ? "chevron-left" : "chevron-right",
        dir < 0 ? "Show earlier columns" : "Show later columns",
        { x: dir < 0 ? r.x : r.x + r.w - 48, y: top, w: 48, h: 48 },
        () => {
          state.left = next;
          ui.invalidate();
        },
        { disabled: left === next || p.disabled },
      );
    }
    drawText(
      ui,
      left + 1 + "–" + (left + columns) + " / " + p.columns + " columns",
      r.x + r.w / 2,
      top + 12,
      { align: "center", size: 14, color: palette.muted, width: r.w - 112 },
    );
  }
  for (let y = 0; y < p.rows; y++)
    for (let x = 0; x < columns; x++)
      drawSlot(ui, layout.at(x, y), { well: true });
  const box = (i: PlannedSlot) => {
    const a = Math.max(0, i.x - left),
      b = Math.min(columns, i.x + i.w - left);
    if (b <= a || i.y < 0 || i.y + i.h > p.rows) return;
    const slot = layout.at(a, i.y, b - a, i.h);
    return { x: slot.x + 2, y: slot.y + 2, w: slot.w - 4, h: slot.h - 4 };
  };
  const place = (
    item: PlannedSlot,
    x: number,
    y: number,
    grab: { fx: number; fy: number },
  ) => {
    const rect = layout.rect;
    if (
      x < rect.x ||
      y < rect.y ||
      x >= rect.x + rect.w ||
      y >= rect.y + rect.h
    )
      return;
    const w = item.w * cell - 4,
      h = item.h * cell - 4;
    const at = snapSlot(
      layout,
      { x: x - grab.fx * w, y: y - grab.fy * h, w, h },
      columns,
      p.rows,
      item.w,
      item.h,
    );
    return { ...item, x: left + at.x, y: at.y };
  };
  const hit: CanvasUI["hits"][number] = {
    id: p.id,
    label: "Place selected crate",
    rect: layout.rect,
    disabled: p.disabled,
    action: (e) => {
      if (!e || !selected) return;
      const to = place(selected, e.x, e.y, { fx: 0.5, fy: 0.5 });
      if (to) p.move(selected.id, to.x, to.y);
    },
  };
  ui.hits.push(hit);
  const paint = (i: PlannedSlot, b: Rect, active: boolean) => {
    const color = i.fixed
      ? palette.muted
      : i.blocked
        ? slotTone.reject
        : active
          ? slotTone.accept
          : palette.blue;
    drawSlot(ui, b, {
      selected: !i.fixed,
      feedback: i.blocked ? "reject" : active ? "accept" : undefined,
    });
    drawIcon(ui, { x: b.x + 3, y: b.y + 3, w: b.w - 6, h: b.h - 6 }, "crate", {
      color,
    });
    const c = ui.ctx;
    c.save();
    c.translate(b.x + b.w / 2, b.y + b.h / 2);
    c.rotate((-i.turns * Math.PI) / 2);
    c.fillStyle = color;
    c.fillRect(-4, -((i.turns % 2 ? b.w : b.h) / 2) + 1, 8, 3);
    c.restore();
  };
  for (const i of p.items) {
    const b = box(i);
    if (!b) continue;
    paint(i, b, i === selected);
    if (i.fixed) continue;
    const itemHit: CanvasUI["hits"][number] = {
      id: p.id + "-" + i.id,
      label: i.label,
      rect: b,
      disabled: p.disabled,
      action: () => p.select(i.id),
    };
    ui.hits.push(itemHit);
    wireSlotDrag(ui, itemHit, {
      held: () => !!state.grab,
      grab(x, y) {
        state.grab = { id: i.id, ...slotGrab(b, x, y) };
        p.select(i.id);
        ui.invalidate();
      },
      cancel() {
        state.grab = undefined;
        ui.invalidate();
      },
      drop(x, y) {
        const grab = state.grab;
        state.grab = undefined;
        const to = grab?.id === i.id && place(i, x, y, grab);
        if (to && !p.disabled) p.move(i.id, to.x, to.y);
        ui.invalidate();
      },
    });
  }
  if (state.grab) {
    const i = p.items.find((i) => i.id === state.grab?.id);
    const { x, y } = ui.pointerPosition();
    const to = i && place(i, x, y, state.grab);
    const b = to && box(to);
    if (to && b) paint(to, b, true);
  }
}
