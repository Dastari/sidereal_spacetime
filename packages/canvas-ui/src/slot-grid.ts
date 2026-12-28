import { themed, uiTheme } from "@sidereal/ui/theme";
import { alpha, chamfer } from "./kit/display/text";
import {
  ITEM_RARITY_PALETTES,
  itemRarity,
  type ItemRarity,
} from "./item-frame";
import { framed } from "./later-builds";
import type { Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";

const { colors, surface } = uiTheme;
/** Where a held item may go, and where it may not. */
export const slotTone = themed(() => ({
  accept: colors.signalYellow,
  reject: colors.signalRed,
}));

/** One cell of a storage grid. Quiet, so the items on it carry the picture. A
 * grid repaints hundreds of these, so it is one path with no gradient or blur. */
function well(ui: CanvasUI, r: Rect, active: boolean, tint?: string) {
  const c = ui.ctx;
  c.save();
  chamfer(ui, r, Math.min(5, r.w * 0.16, r.h * 0.16));
  // Without borders the cells are a shade of their own.
  c.fillStyle = framed()
    ? alpha(active ? surface.raised : surface.inset, 0.72)
    : active
      ? colors.raised
      : colors.input;
  c.fill();
  c.lineWidth = tint ? 2 : 1;
  c.strokeStyle = tint ?? alpha(palette.line, active ? 0.7 : 0.3);
  if (tint || framed()) c.stroke();
  c.restore();
}

/** The colour of an item better than common: light rising from the bottom edge and
 * a coloured frame. A common item keeps the plain frame, so the others stand out. */
export function drawRarity(
  ui: CanvasUI,
  r: Rect,
  rarity: ItemRarity | undefined,
  options: { readonly cut: number; readonly lit?: boolean },
) {
  if (!rarity || rarity === "common") return;
  const { edge, bright } = ITEM_RARITY_PALETTES[rarity];
  const c = ui.ctx;
  c.save();
  chamfer(ui, r, options.cut);
  const light = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  light.addColorStop(0, alpha(edge, 0.05));
  light.addColorStop(1, alpha(edge, options.lit ? 0.3 : 0.22));
  c.fillStyle = light;
  c.fill();
  c.strokeStyle = options.lit ? bright : alpha(edge, 0.85);
  c.lineWidth = 1.5;
  c.stroke();
  c.restore();
}

/** An item, or an equipment slot waiting for one, in the same inset tile the
 * character screen uses. */
function tile(ui: CanvasUI, r: Rect, o: SlotStyle, tint?: string) {
  const c = ui.ctx;
  const cut = Math.max(4, Math.min(9, Math.min(r.w, r.h) * 0.13));
  const lit = !o.disabled && !!(tint || o.selected || o.hovered || o.focused);
  c.save();
  if (o.disabled) c.globalAlpha *= 0.46;
  chamfer(ui, r, cut);
  c.fillStyle = framed()
    ? alpha(
        lit ? surface.raised : o.empty ? surface.inset : surface.panel,
        o.empty && !lit ? 0.72 : 0.94,
      )
    : lit || !o.empty
      ? colors.raised
      : colors.input;
  c.fill();
  if (tint && !o.disabled) {
    c.fillStyle = alpha(tint, 0.13);
    c.fill();
  }
  c.strokeStyle =
    (!o.disabled && tint) ||
    (lit ? palette.blue : alpha(palette.line, o.empty ? 0.5 : 0.9));
  c.lineWidth = tint || o.selected ? 2 : 1;
  if (lit) {
    c.shadowColor = c.strokeStyle;
    c.shadowBlur = o.selected || tint ? uiTheme.glow.active : uiTheme.glow.soft;
  }
  if (lit || framed()) c.stroke();
  c.shadowBlur = 0;
  // Where a held item may go matters more than what the slot holds now.
  if (!tint && !o.empty) {
    drawRarity(ui, r, o.rarity, { cut, lit: lit && !o.selected });
    if (o.selected && !o.disabled) {
      chamfer(ui, r, cut);
      c.strokeStyle = palette.blue;
      c.lineWidth = 2;
      c.stroke();
    }
  }
  if (o.focused && !o.disabled && !tint) {
    chamfer(ui, r, cut, 2.5);
    c.strokeStyle = palette.text;
    c.lineWidth = uiTheme.frame.focusWidth;
    c.stroke();
  }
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
export interface SlotStyle {
  readonly empty?: boolean;
  readonly selected?: boolean;
  readonly hovered?: boolean;
  readonly focused?: boolean;
  readonly disabled?: boolean;
  /** The held item belongs here. */
  readonly compatible?: boolean;
  readonly feedback?: SlotFeedback;
  readonly active?: boolean;
  /** The thin cell used for large empty grids. */
  readonly well?: boolean;
  /** Of the item in the slot. Colours the frame, except while a drop is shown. */
  readonly rarity?: ItemRarity;
}
export function drawSlot(ui: CanvasUI, box: Rect, style: SlotStyle = {}) {
  const disabled = style.disabled || style.feedback === "disabled";
  const tint = disabled
    ? undefined
    : style.feedback === "reject"
      ? slotTone.reject
      : style.feedback === "accept" || style.compatible
        ? slotTone.accept
        : undefined;
  if (style.well) well(ui, box, !!style.active, tint);
  else tile(ui, box, { ...style, disabled }, tint);
}
export function drawSlotWell(ui: CanvasUI, box: Rect, active = false) {
  drawSlot(ui, box, { well: true, active });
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
  c.fillStyle = surface.scrim;
  c.fill();
  c.strokeStyle = slotTone.reject;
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
    rarity: stack && itemRarity(stack.definitionId, stack.id),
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

/** Storage and floor plans keep the point the player picked up under the pointer. */
export function slotGrab(box: Rect, px?: number, py?: number) {
  const fraction = (p: number | undefined, start: number, size: number) =>
    p === undefined || size <= 0
      ? 0
      : Math.max(0, Math.min(1, (p - start) / size));
  return { fx: fraction(px, box.x, box.w), fy: fraction(py, box.y, box.h) };
}
export function snapSlot(
  grid: { rect: Rect; cell: number },
  box: Rect,
  columns: number,
  rows: number,
  w: number,
  h: number,
) {
  const clamp = (v: number, max: number) =>
    Math.max(0, Math.min(Math.max(0, max), v));
  return {
    x: clamp(Math.round((box.x - 2 - grid.rect.x) / grid.cell), columns - w),
    y: clamp(Math.round((box.y - 2 - grid.rect.y) / grid.cell), rows - h),
  };
}
export function wireSlotDrag(
  ui: CanvasUI,
  hit: Hit,
  handlers: {
    held: () => boolean;
    grab: (x: number, y: number) => void;
    cancel: () => void;
    drop: (x: number, y: number) => void;
  },
) {
  hit.cancel = handlers.cancel;
  hit.drag = (dx, dy) => {
    if (hit.disabled || handlers.held()) return;
    const p = ui.pointerPosition();
    handlers.grab(p.x - dx, p.y - dy);
  };
  hit.drop = handlers.drop;
}
