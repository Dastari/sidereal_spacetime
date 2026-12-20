import { drawHudIcon } from "./hud-icons";
import { drawTransferSlot, type TransferSlot } from "./slot-grid";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Stack = {
  name: string;
  quantity: number;
  action: () => void;
  enabled: boolean;
  transfer?: Partial<TransferSlot>;
};
export interface ManualProcessor {
  title: string;
  instance?: string;
  input: Stack;
  output: Stack;
  progress: number;
  status: string;
  recipe: string;
}

/** One inventory well per direction. A pending operation disables its own hit. */
export function drawManualProcessor(
  ui: CanvasUI,
  rect: Rect,
  state: ManualProcessor,
) {
  const { x, y, w } = rect;
  const side = Math.min(82, Math.floor((w - 104) / 2));
  if (side < 40 || rect.h < 188) return;
  ui.panel(rect);
  ui.text(state.title, x + 15, y + 12, 18, palette.text, w - 30);
  const middle = w - 2 * side - 56;
  const left = x + side + 28;
  for (const k of ["input", "output"] as const) {
    const stack = state[k],
      id = (state.instance ?? "processor") + "-" + k;
    const r = {
      x: k === "input" ? x + 14 : x + w - 14 - side,
      y: y + 60,
      w: side,
      h: side,
    };
    ui.text(
      k === "input" ? "Input" : "Output",
      r.x,
      r.y - 20,
      13,
      palette.blue,
      side,
    );
    drawTransferSlot(ui, r, {
      ...stack.transfer,
      id,
      label: (k === "input" ? "Load " : "Collect ") + stack.name,
      disabled: !stack.enabled,
      activate: stack.enabled ? stack.action : undefined,
    });
    if (stack.quantity) {
      ui.text(stack.name, r.x + 6, r.y + 6, 13, palette.text, side - 12);
      ui.text(
        "×" + stack.quantity,
        r.x + 6,
        r.y + side - 25,
        17,
        k === "input" ? palette.gold : palette.green,
        side - 12,
      );
    } else
      ui.text(
        "Empty",
        r.x + 6,
        r.y + side / 2 - 8,
        13,
        palette.muted,
        side - 12,
      );
  }
  drawHudIcon(
    ui,
    { x: left + middle / 2 - 12, y: y + 47, w: 24, h: 24 },
    "flame",
    { color: palette.gold },
  );
  ui.bar(
    { x: left, y: y + 78, w: middle, h: 12 },
    state.progress,
    palette.gold,
  );
  ui.text(state.status, left, y + 97, 13, palette.text, middle);
  ui.text(state.recipe, x + 14, y + rect.h - 30, 14, palette.muted, w - 28);
}
