import {
  drawItemFrame,
  ITEM_RARITY_PALETTES,
  type ItemFrameOptions,
} from "./item-frame";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";
/** A low-contrast socket under each physical cell. Keep the grid light
 * enough to read beneath a ghost. Reserve the double metal rim for items.
 * Empty cells are the common case, so draw one path and no gradients. */
function well(ui: CanvasUI, r: Rect, active: boolean, tint?: string) {
  const c = ui.ctx;
  const x = r.x + 0.5,
    y = r.y + 0.5;
  const right = x + r.w - 1,
    bottom = y + r.h - 1;
  const cut = Math.min(5, r.w * 0.16, r.h * 0.16);
  c.save();
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(x + cut, y);
  c.lineTo(right - cut, y);
  c.lineTo(right, y + cut);
  c.lineTo(right, bottom - cut);
  c.lineTo(right - cut, bottom);
  c.lineTo(x + cut, bottom);
  c.lineTo(x, bottom - cut);
  c.lineTo(x, y + cut);
  c.closePath();
  c.fillStyle = active ? "#0b2441d1" : "#030f21ce";
  c.fill();
  c.lineWidth = tint ? 2 : 1;
  c.strokeStyle = tint ?? (active ? "#387aa3" : "#204566");
  c.stroke();
  c.fillStyle = active ? "#72caff85" : "#659bce50";
  c.fillRect(r.x + r.w / 2 - 4, r.y + r.h - 2, 8, 1);
  c.restore();
}

/** Carry the item's rarity into the recessed glass. The narrow lit edge
 * belongs to the item, leaving the outer corners clear for keyboard focus. */
function occupied(
  ui: CanvasUI,
  r: Rect,
  options: Omit<ItemFrameOptions, "empty">,
) {
  drawItemFrame(ui, r, options);
  if (
    options.disabled ||
    options.compatible ||
    options.rejected ||
    Math.min(r.w, r.h) < 32
  )
    return;
  const p = ITEM_RARITY_PALETTES[options.rarity];
  const c = ui.ctx;
  c.save();
  const w = r.w - 12,
    h = r.h - 12,
    x = r.x + 6,
    y = r.y + 6;
  const wash = c.createLinearGradient(x, y, x + 0.38 * w, y + h);
  wash.addColorStop(0, p.glow);
  wash.addColorStop(0.36, p.wash);
  wash.addColorStop(0.66, "transparent");
  wash.addColorStop(1, p.wash);
  c.globalAlpha *= options.hovered || options.selected ? 0.94 : 0.65;
  c.fillStyle = wash;
  c.fillRect(x, y, w, h);
  c.fillStyle = p.bright;
  c.fillRect(x + w * 0.27, r.y + 2, w * 0.46, 2);
  c.restore();
}

export const SLOT_SIZE = 48;
export interface SlotLayout {
  columns: number;
  rows: number;
  scale?: number;
  width?: number;
  height?: number;
  gap?: number;
}

/** Logical pixels. Scale affects both hit and paint geometry, never inventory capacity. */
export function slotGrid({ x, y }: Pick<Rect, "x" | "y">, layout: SlotLayout) {
  const {
    columns,
    rows,
    scale = 1,
    width = SLOT_SIZE,
    height = width,
    gap = 0,
  } = layout;
  if (
    ![columns, rows].every((n) => Number.isSafeInteger(n) && n > 0) ||
    ![scale, width, height].every((n) => Number.isFinite(n) && n > 0) ||
    !Number.isFinite(gap) ||
    gap < 0
  )
    throw new RangeError("Invalid inventory grid dimensions");
  const w = width * scale,
    h = height * scale,
    g = gap * scale;
  return {
    columns,
    rows,
    cell: w,
    rect: { x, y, w: (w + g) * columns - g, h: (h + g) * rows - g },
    at(col: number, row: number, spanX = 1, spanY = 1): Rect {
      if (
        !Number.isInteger(col) ||
        !Number.isInteger(row) ||
        col < 0 ||
        row < 0 ||
        !Number.isSafeInteger(spanX) ||
        !Number.isSafeInteger(spanY) ||
        spanX < 1 ||
        spanY < 1 ||
        col + spanX > columns ||
        row + spanY > rows
      )
        throw new RangeError("Outside inventory grid");
      return {
        x: x + col * (w + g),
        y: y + row * (h + g),
        w: (w + g) * spanX - g,
        h: (h + g) * spanY - g,
      };
    },
  };
}

export interface SlotStack {
  id: string;
  definitionId: string;
  quantity?: number;
  /** Oriented cell footprint, independent of quantity. Omit for loose resources. */
  width?: number;
  height?: number;
  tags?: readonly string[];
}
export interface SlotFilter {
  allow?: readonly string[];
  deny?: readonly string[];
  requireTag?: string;
  maxUnits?: number;
  disabled?: boolean;
  /** Use the game's current placement, ownership or recipe rules. */
  reason?: (stack: SlotStack) => string | undefined;
}
export function slotRefusal(stack: SlotStack, filter: SlotFilter) {
  if (filter.disabled) return "Slot disabled";
  if (
    stack.quantity !== undefined &&
    (!Number.isSafeInteger(stack.quantity) || stack.quantity < 1)
  )
    return "Invalid stack quantity";
  if (filter.maxUnits !== undefined && (stack.quantity ?? 1) > filter.maxUnits)
    return "Stack exceeds slot capacity";
  if (
    filter.deny?.includes(stack.definitionId) ||
    (filter.allow && !filter.allow.includes(stack.definitionId)) ||
    (filter.requireTag && !stack.tags?.includes(filter.requireTag))
  )
    return "This slot does not accept that item";
  return filter.reason?.(stack);
}

export type SlotFeedback = "accept" | "reject" | "disabled";
type SlotStyle = Partial<ItemFrameOptions> & {
  feedback?: SlotFeedback;
  active?: boolean;
  /** The thin cell well is used for large empty grids. */
  well?: boolean;
};
export function drawSlot(ui: CanvasUI, box: Rect, style: SlotStyle = {}) {
  const disabled = style.disabled || style.feedback === "disabled";
  const gold = style.feedback === "accept" || style.compatible;
  const red = style.feedback === "reject";
  if (style.well) {
    well(
      ui,
      box,
      !!style.active,
      disabled ? undefined : red ? "#ff5a7a" : gold ? palette.gold : undefined,
    );
  } else {
    const options = {
      rarity: "common" as const,
      ...style,
      disabled,
      compatible: gold,
      rejected: red,
    };
    if (options.empty) drawItemFrame(ui, box, options);
    else occupied(ui, box, options);
  }
}
export function drawSlotWell(ui: CanvasUI, box: Rect, active = false) {
  drawSlot(ui, box, { well: true, active });
}
export function drawOccupiedSlot(
  ui: CanvasUI,
  box: Rect,
  options: Omit<ItemFrameOptions, "empty">,
) {
  drawSlot(ui, box, options);
}
/** Last paint, above the held icon. No second outline around the frame. */
export function drawForbidden(ui: CanvasUI, box: Rect) {
  const c = ui.ctx,
    r = Math.min(12, box.w * 0.28, box.h * 0.28),
    x = box.x + box.w - r - 3,
    y = box.y + r + 3;
  c.save();
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = "#180911";
  c.fill();
  c.strokeStyle = "#ff5066";
  c.lineWidth = Math.max(2, r * 0.26);
  c.stroke();
  c.beginPath();
  c.moveTo(x - r * 0.69, y - r * 0.69);
  c.lineTo(x + r * 0.69, y + r * 0.69);
  c.stroke();
  c.restore();
}

// Canvas windows clip hits by copying their rectangles. Keep the binding on
// the hit itself so it follows clipping and disappears on the next repaint.
const transfer = Symbol("transfer");
type Hit = CanvasUI["hits"][number] & {
  [transfer]?: TransferSlot & { gridReceiver?: boolean };
};
export interface TransferSlot extends SlotFilter {
  id: string;
  label: string;
  stack?: SlotStack;
  activate?: () => void;
  receive?: (stack: SlotStack) => void;
  draggable?: boolean;
}

const held = new WeakMap<CanvasUI, { source: string; stack: SlotStack }>();
export function holdStack(ui: CanvasUI, source: string, stack?: SlotStack) {
  if (stack) held.set(ui, { source, stack });
  else if (held.get(ui)?.source === source) held.delete(ui);
}
export function heldStack(ui: CanvasUI) {
  return held.get(ui)?.stack;
}
export function isTransferSlot(hit: Hit | undefined) {
  return (
    !!hit?.[transfer] &&
    !hit[transfer].gridReceiver &&
    hit[transfer].id === hit.id
  );
}
export function slotDestination(hit: Hit | undefined, stack: SlotStack) {
  const slot = hit?.[transfer];
  if (!slot || slot.id !== hit?.id) return;
  const disabled = !!slot.disabled || !slot.receive;
  const reason = disabled ? "Slot disabled" : slotRefusal(stack, slot);
  return { disabled, reason, receive: reason ? undefined : slot.receive };
}
export function registerGridReceiver(hit: Hit, slot: TransferSlot) {
  hit[transfer] = { ...slot, gridReceiver: true };
}
function finishTransfer(ui: CanvasUI, source: string, x: number, y: number) {
  const drag = held.get(ui);
  if (drag?.source !== source) return;
  holdStack(ui, source);
  const original: Hit | undefined = ui.hits.find((h) => h.id === source);
  const live = original?.[transfer];
  if (
    !live?.draggable ||
    live.disabled ||
    live.stack?.id !== drag.stack.id ||
    live.stack.definitionId !== drag.stack.definitionId
  )
    return;
  const target = ui.hits
    .slice()
    .reverse()
    .find(
      (h) =>
        x >= h.rect.x &&
        x < h.rect.x + h.rect.w &&
        y >= h.rect.y &&
        y < h.rect.y + h.rect.h,
    );
  if (target === original) return;
  slotDestination(target, live.stack)?.receive?.(live.stack);
}

/** Windows on one canvas share the drag. Only the frontmost live hit can receive.
 * Hosts supply state and a command, never a client-side inventory mutation. */
export function drawTransferSlot(
  ui: CanvasUI,
  box: Rect,
  slot: TransferSlot,
  paint?: (box: Rect) => void,
) {
  const { id, stack, disabled } = slot;
  const hit: Hit = {
    id,
    label: slot.label,
    rect: box,
    disabled,
    action: slot.activate,
  };
  hit[transfer] = slot;
  const drag = held.get(ui);
  const target =
    drag && drag.source !== id ? slotDestination(hit, drag.stack) : undefined;
  const hovered = ui.hover === id;
  drawSlot(ui, box, {
    empty: !stack,
    disabled,
    hovered,
    focused: ui.focus === id,
    selected: drag?.source === id,
    feedback: target?.disabled
      ? "disabled"
      : target?.reason
        ? "reject"
        : target
          ? "accept"
          : undefined,
  });
  paint?.(box);
  if (target?.disabled && hovered) drawForbidden(ui, box);
  if (stack && slot.draggable && !disabled) {
    hit.drag = () => {
      holdStack(ui, id, stack);
      ui.invalidate();
    };
    hit.cancel = () => {
      holdStack(ui, id);
      ui.invalidate();
    };
    hit.drop = (x, y) => {
      finishTransfer(ui, id, x, y);
      ui.invalidate();
    };
  }
  ui.hits.push(hit);
}
export function drawSlotInventory(
  ui: CanvasUI,
  origin: Pick<Rect, "x" | "y">,
  layout: SlotLayout,
  slotAt: (index: number) => TransferSlot,
  paint?: (box: Rect, slot: TransferSlot) => void,
) {
  const grid = slotGrid(origin, layout);
  const slots = Array.from({ length: grid.columns * grid.rows }, (_, i) =>
    slotAt(i),
  );
  const owners = new Map<number, string>();
  // A stack has one anchor and one interactive frame, even when it spans cells.
  for (const [i, slot] of slots.entries()) {
    if (!slot.stack) continue;
    const { width = 1, height = 1 } = slot.stack;
    grid.at(i % grid.columns, Math.floor(i / grid.columns), width, height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = i + x + y * grid.columns;
        if (owners.has(index))
          throw new RangeError("Overlapping inventory footprints");
        owners.set(index, slot.stack.id);
      }
  }
  function reason(index: number, stack: SlotStack) {
    const { width = 1, height = 1 } = stack;
    if (
      !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) ||
      width < 1 ||
      height < 1 ||
      (index % grid.columns) + width > grid.columns ||
      Math.floor(index / grid.columns) + height > grid.rows
    )
      return "Outside inventory grid";
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const cell = index + x + y * grid.columns;
        const owner = owners.get(cell);
        if (owner !== undefined && owner !== stack.id) return "Occupied";
        const slot = slots[cell];
        if (!slot.receive) return "Slot disabled";
        const refusal = slotRefusal(stack, slot);
        if (refusal) return refusal;
      }
  }
  for (let row = 0; row < grid.rows; row++)
    for (let col = 0; col < grid.columns; col++) {
      const index = row * grid.columns + col;
      const slot = slots[index];
      if (!slot.stack && owners.has(index)) continue;
      const box = grid.at(col, row, slot.stack?.width, slot.stack?.height);
      const { id, label, stack, activate, receive, disabled, draggable } = slot;
      drawTransferSlot(
        ui,
        box,
        {
          id,
          label,
          stack,
          activate,
          receive,
          disabled,
          draggable,
          reason: (item) => reason(index, item),
        },
        (box) => paint?.(box, slot),
      );
    }
  return grid.rect;
}
