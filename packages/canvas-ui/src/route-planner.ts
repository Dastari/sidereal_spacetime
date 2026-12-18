import type { Rect } from "./layout";
import { grid } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type RouteEdit = "less" | "more" | "flip" | "undo" | "reset";
export interface RoutePlanState {
  axis: "X" | "Y";
  coordinate: number;
  length: number;
  changed: boolean;
  canUndo: boolean;
  canLess: boolean;
  canMore: boolean;
  canFlip: boolean;
}
export interface RoutePlanner {
  read(id: string): RoutePlanState;
  edit(id: string, step: RouteEdit): void;
  notice(): string;
}
export const routePlannerHeight = 184;
/** A single circuit selector and half-metre routing controls shared by planning and the gallery. */
export function drawRoutePlanner(
  ui: CanvasUI,
  r: Rect,
  state: RoutePlanState,
  label: string,
  index: number,
  total: number,
  pick: (index: number) => void,
  edit: (step: RouteEdit) => void,
) {
  const compact = r.w >= 270;
  const row = (offset: number) => ({ ...r, y: r.y + offset, h: 29 });
  const stepper = row(0);
  ui.button(
    "inspector-previous",
    "‹",
    { ...stepper, w: 30 },
    () => pick((index + total - 1) % total),
    { disabled: total < 2 },
  );
  ui.text(
    `Route ${index + 1} / ${total}`,
    r.x + 37,
    r.y + 5,
    14,
    palette.blue,
    r.w - 72,
  );
  ui.button(
    "inspector-next",
    "›",
    { ...stepper, x: r.x + r.w - 30, w: 30 },
    () => pick((index + 1) % total),
    { disabled: total < 2 },
  );
  ui.text(label, r.x, r.y + 34, 15, palette.text, r.w);
  ui.text(
    `${state.length.toFixed(1)} m · ${state.changed ? "Local edit" : "Original"}`,
    r.x,
    r.y + 54,
    13,
    palette.muted,
    r.w,
  );
  ui.button(
    "inspector-flip",
    `Bend ${state.axis} ${state.coordinate.toFixed(1)} m · Flip`,
    compact ? { ...row(76), w: r.w * 0.49 } : row(76),
    () => edit("flip"),
    { disabled: !state.canFlip, variant: "secondary" },
  );
  const nudge = grid(
    compact ? { ...row(76), x: r.x + r.w * 0.51, w: r.w * 0.49 } : row(111),
    2,
    2,
    5,
  );
  const history = grid(row(compact ? 111 : 146), 2, 2, 5);
  ui.button("inspector-less", "−0.5 m", nudge[0], () => edit("less"), {
    disabled: !state.canLess,
  });
  ui.button("inspector-more", "+0.5 m", nudge[1], () => edit("more"), {
    disabled: !state.canMore,
  });
  ui.button("inspector-undo", "Undo", history[0], () => edit("undo"), {
    disabled: !state.canUndo,
    variant: "secondary",
  });
  ui.button("inspector-reset", "Reset", history[1], () => edit("reset"), {
    disabled: !state.changed,
    variant: "secondary",
  });
}
