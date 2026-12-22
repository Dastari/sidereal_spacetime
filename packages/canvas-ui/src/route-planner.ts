import { drawButton, drawIconButton } from "./kit/display/button";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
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
export const routePlannerHeight = 170;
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
  const h = 32,
    gap = 6;
  const cell = (row: number, i: number, columns: number) => {
    const w = (r.w - gap * (columns - 1)) / columns;
    return { x: r.x + i * (w + gap), y: r.y + row, w, h };
  };
  drawIconButton(
    ui,
    "inspector-previous",
    "chevron-left",
    "Previous route",
    { x: r.x, y: r.y, w: h, h },
    () => pick((index + total - 1) % total),
    { variant: "secondary", disabled: total < 2 },
  );
  drawText(ui, label, r.x + r.w / 2, r.y, {
    size: 15,
    align: "center",
    width: r.w - 2 * h - 12,
  });
  drawText(ui, `Route ${index + 1} of ${total}`, r.x + r.w / 2, r.y + 18, {
    size: 13,
    align: "center",
    color: palette.muted,
    width: r.w - 2 * h - 12,
  });
  drawIconButton(
    ui,
    "inspector-next",
    "chevron-right",
    "Next route",
    { x: r.x + r.w - h, y: r.y, w: h, h },
    () => pick((index + 1) % total),
    { variant: "secondary", disabled: total < 2 },
  );
  const length = drawText(
    ui,
    `${state.length.toFixed(1)} m`,
    r.x + r.w,
    r.y + 43,
    { size: 14, align: "right" },
  );
  drawText(
    ui,
    `Bend at ${state.axis} ${state.coordinate.toFixed(1)} m${state.changed ? " · Edited" : ""}`,
    r.x,
    r.y + 43,
    {
      size: 14,
      color: state.changed ? palette.gold : palette.muted,
      width: r.w - length - 8,
    },
  );
  const small = { fontSize: 14 };
  drawButton(
    ui,
    "inspector-less",
    "−0.5 m",
    cell(66, 0, 2),
    () => edit("less"),
    { ...small, disabled: !state.canLess },
  );
  drawButton(
    ui,
    "inspector-more",
    "+0.5 m",
    cell(66, 1, 2),
    () => edit("more"),
    { ...small, disabled: !state.canMore },
  );
  drawButton(
    ui,
    "inspector-flip",
    "Flip",
    cell(104, 0, 3),
    () => edit("flip"),
    {
      ...small,
      disabled: !state.canFlip,
    },
  );
  drawButton(
    ui,
    "inspector-undo",
    "Undo",
    cell(104, 1, 3),
    () => edit("undo"),
    {
      ...small,
      disabled: !state.canUndo,
    },
  );
  drawButton(
    ui,
    "inspector-reset",
    "Reset",
    cell(104, 2, 3),
    () => edit("reset"),
    { ...small, disabled: !state.changed },
  );
}
