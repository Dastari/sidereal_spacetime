import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { clampLines, drawText, textWidth } from "./kit/display/text";
import { flex, type Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { palette, type CanvasUI } from "./toolkit";

const placementKeys = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
  "KeyR",
]);

export interface DeckPlacementToolbarState {
  title: string;
  x: number;
  y: number;
  /** Current footprint in metres, after rotation. */
  width: number;
  height: number;
  /** Support plane above the walking surface, in metres. */
  baseZM?: number;
  quarterTurns: number;
  pending: boolean;
  problem?: string;
  rotate: () => void;
  confirm: () => void;
  cancel: () => void;
}

/** The action row stays anchored when selection or feedback changes. */
export function deckPlacementLayout(view: Rect) {
  const margin = Math.min(view.w < 600 ? 8 : 16, view.w / 20, view.h / 18);
  const w = Math.min(808, view.w - margin * 2);
  const stacked = w < 634;
  const compact = stacked && view.h < 340;
  const h = Math.min(view.h - margin * 2, stacked ? (compact ? 94 : 128) : 86);
  const panel = {
    x: view.x + (view.w - w) / 2,
    y: view.y + view.h - margin - h,
    w,
    h,
  };
  const pad = Math.min(stacked ? 10 : 14, w / 16);
  const rowW = stacked ? w - 2 * pad : Math.min(335, w * 0.46);
  const rowH = Math.min(h * 0.49, compact ? 34 : 42);
  const row = {
    x: panel.x + w - pad - rowW,
    y: panel.y + (stacked ? h - rowH - (compact ? 7 : 10) : (h - rowH) / 2),
    w: rowW,
    h: rowH,
  };
  const [cancel, rotate, confirm] = flex(
    row,
    [1, 1, 1.12],
    Math.min(8, rowW / 32),
  );
  const details = {
    x: panel.x + pad,
    y: panel.y + (compact ? 6 : 10),
    w: stacked ? rowW : row.x - panel.x - 2 * pad,
    h: stacked ? row.y - panel.y - (compact ? 10 : 14) : h - 20,
  };
  return { panel, cancel, rotate, confirm, details, compact };
}

export function drawDeckPlacement(
  ui: CanvasUI,
  read: () => DeckPlacementToolbarState,
  view: Rect,
  state = read(),
) {
  const {
    panel,
    details: r,
    cancel,
    rotate,
    confirm,
    compact,
  } = deckPlacementLayout(view);
  const angle = state.quarterTurns * 90;
  const level = state.baseZM ? `  ↑ ${state.baseZM} m` : "";
  const cell = `X ${state.x}  Y ${state.y}${level}  /  ${state.width} × ${state.height} m  /  ${angle}°`;
  const hint = !ui.sceneKeyCodes
    ? "Ready to apply"
    : ui.inputModality === "gamepad"
      ? "Ready  ·  Left stick moves  ·  X rotates"
      : r.w > 340
        ? "Ready  ·  Drag or WASD to move  ·  R rotates"
        : "Drag to move  ·  R to rotate";
  const status = state.pending
    ? "Waiting for the ship…"
    : state.problem || hint;
  const accent = state.pending
    ? palette.blue
    : state.problem
      ? palette.gold
      : palette.green;
  drawPlate(ui, panel);
  const glyph = r.w >= 310 ? (compact ? 30 : 40) : 0;
  if (glyph)
    drawIcon(
      ui,
      { x: r.x, y: r.y + (r.h - glyph) / 2, w: glyph, h: glyph },
      "crate",
      { color: state.problem ? palette.gold : palette.blue },
    );
  const offset = glyph ? glyph + 12 : 0;
  const x = r.x + offset,
    width = r.w - offset;
  const line = compact ? 17 : 22;
  drawText(ui, state.title, x, r.y, { size: compact ? 15 : 18, width });
  drawText(ui, cell, x, r.y + line, {
    size: compact || width < 220 ? 12 : 14,
    color: palette.blue,
    width,
  });
  drawText(ui, status, x, r.y + 2 * line, {
    size: compact ? 12 : 14,
    color: accent,
    width,
  });
  const description = state.title + ". " + cell + ". " + status;
  drawButton(
    ui,
    "deck-cancel",
    "Cancel",
    cancel,
    () => {
      const latest = read();
      if (!latest.pending) latest.cancel();
    },
    {
      variant: "ghost",
      disabled: state.pending,
      description: "Cancel placement. " + description,
    },
  );
  drawButton(
    ui,
    "deck-rotate",
    ui.sceneKeyCodes && rotate.w >= 100 && ui.inputModality !== "gamepad"
      ? "R   Rotate"
      : "Rotate",
    rotate,
    () => {
      const latest = read();
      if (!latest.pending) latest.rotate();
    },
    {
      variant: "secondary",
      disabled: state.pending,
      description: "Rotate 90 degrees. " + description,
    },
  );
  drawButton(
    ui,
    "deck-confirm",
    state.pending ? "Saving…" : "Apply",
    confirm,
    () => {
      const latest = read();
      // A pointer release between paints must never commit an unseen footprint.
      if (
        !latest.pending &&
        !latest.problem &&
        latest.title === state.title &&
        latest.x === state.x &&
        latest.baseZM === state.baseZM &&
        latest.y === state.y &&
        latest.quarterTurns === state.quarterTurns &&
        latest.width === state.width &&
        latest.height === state.height
      )
        state.confirm();
    },
    {
      variant: "primary",
      disabled: state.pending || !!state.problem,
      pending: state.pending,
      description: "Apply placement. " + description,
    },
  );
}

/** The pointer and the placement keys go to the deck. Modal keeps hidden inventory and game
 * shortcuts inactive. The panel, focused controls and any active gesture still consume input. */
export function openDeck(ui: CanvasUI, pending: boolean) {
  ui.modal = true;
  ui.allowScenePointer = true;
  ui.sceneKeyCodes = pending ? undefined : placementKeys;
}

/** Beside the pointer while a crate is dragged on the deck: that it fits, or why it does not.
 * Takes page coordinates, because the drag keeps its pointer events for itself. */
export function drawDeckDragNote(
  ui: CanvasUI,
  at: { clientX: number; clientY: number },
  { problem, status }: { problem?: string; status: string },
) {
  const page = ui.canvas.getBoundingClientRect();
  const x = (at.clientX - page.left) / ui.scale,
    y = (at.clientY - page.top) / ui.scale;
  const text = problem ?? status,
    hint = ui.pointerType === "touch" ? "" : "Q / E turn",
    color = problem ? palette.red : palette.green;
  const wide = Math.max(textWidth(ui, text, 15), textWidth(ui, hint, 12));
  const w = Math.min(ui.width - 16, wide + 48);
  // A long reason takes a second line on a phone.
  const { lines } = clampLines(ui, text, w - 44, 2, 15, "label");
  const h = 13 + lines.length * 19 + (hint ? 14 : 0);
  // Above the pointer: the crate itself lies under and below it.
  const r = {
    x: Math.max(8, Math.min(x + 22, ui.width - w - 8)),
    y: Math.max(8, Math.min(y - h - 22, ui.height - h - 8)),
    w,
    h,
  };
  drawPlate(ui, r, { accent: color, passive: true });
  drawIcon(
    ui,
    { x: r.x + 10, y: r.y + 8, w: 16, h: 16 },
    problem ? "close" : "check",
    { color, weight: 1.6 },
  );
  lines.forEach((line, i) =>
    drawText(ui, line, r.x + 34, r.y + 7 + i * 19, { size: 15, color }),
  );
  if (hint)
    drawText(ui, hint, r.x + 34, r.y + 7 + lines.length * 19, {
      size: 12,
      color: palette.muted,
      width: w - 44,
    });
}

export function createDeckPlacementToolbar(
  read: () => DeckPlacementToolbarState,
  cancel: () => void,
): CanvasServiceView {
  return {
    close() {
      if (!read().pending) cancel();
      return true;
    },
    scroll: () => false,
    draw(ui) {
      const state = read();
      openDeck(ui, state.pending);
      drawDeckPlacement(
        ui,
        read,
        { x: 0, y: 0, w: ui.width, h: ui.height },
        state,
      );
    },
  };
}
