import { drawBearing } from "./glass-controls";
import { drawButton, drawIconButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import type { KitIcon } from "./kit/display/icon";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export const DESTINATION_STRIP_H = 48;
/** The chosen destination in one row, for the low space between two thumbs. */
export function drawDestinationStrip(
  ui: CanvasUI,
  r: Rect,
  destination: {
    readonly name: string;
    /** How far and which way. */
    readonly way: string;
    readonly turn?: number;
  },
  /** The next in the list, or the one before it. */
  step: (by: 1 | -1) => void,
  go: {
    readonly id: string;
    readonly label: string;
    readonly icon: KitIcon;
    readonly disabled?: boolean;
    readonly run: () => void;
  },
) {
  const size = r.h - 8,
    y = r.y + 4,
    right = r.x + r.w - 4,
    wide = r.w >= 400,
    goW = wide ? 128 : size;
  drawPlate(ui, r);
  drawIconButton(
    ui,
    "destination-before",
    "chevron-left",
    "The destination before",
    { x: r.x + 4, y, w: size, h: size },
    () => step(-1),
  );
  drawIconButton(
    ui,
    "destination-next",
    "chevron-right",
    "Next destination",
    { x: right - goW - 6 - size, y, w: size, h: size },
    () => step(1),
  );
  const { id, label, icon, disabled, run } = go,
    at = { x: right - goW, y, w: goW, h: size };
  if (wide) drawButton(ui, id, label, at, run, { icon, disabled });
  else drawIconButton(ui, id, icon, label, at, run, { disabled });
  let x = r.x + size + 12;
  if (destination.turn !== undefined && wide) {
    drawBearing(ui, { x, y, w: size, h: size }, destination.turn);
    x += size + 8;
  }
  const width = right - goW - size - 14 - x;
  drawText(ui, destination.name, x, r.y + 6, { name: true, size: 16, width });
  drawText(ui, destination.way, x, r.y + 27, {
    size: 14,
    color: palette.muted,
    width,
  });
}

/** Pagination keeps every destination reachable without drawing controls below the viewport. */
export function destinationPagination(
  count: number,
  height: number,
  top: number,
  requestedPage: number,
) {
  // On short displays the expanded list replaces the bearing and observation
  // control. Selecting a destination restores them in the same panel.
  const compact = height - top < 245;
  const listTop = compact ? 49 : 151;
  top = Math.min(top, height - listTop - 80);
  const rows = Math.max(
    1,
    Math.min(5, Math.floor((height - top - listTop - 46) / 34)),
  );
  const pages = Math.max(1, Math.ceil(count / rows));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  return {
    top,
    rows,
    pages,
    page,
    start: page * rows,
    end: Math.min(count, (page + 1) * rows),
    compact,
    listTop,
    panelHeight: listTop + 46 + rows * 34,
  };
}
