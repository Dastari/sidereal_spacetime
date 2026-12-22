import type { CanvasUI } from "./toolkit";
import { palette } from "./toolkit";
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
export interface SharedEntryState {
  admitted: boolean;
  ready: boolean;
  canJoin: boolean;
  pending: boolean;
  contactCount: number;
  message: string;
  reviewRequired: boolean;
}
export interface SharedEntryActions {
  join(): void;
  review(): void;
}
const PAD = 12;
const COPY =
  "Move this ship into the shared system. Your crew, equipment and cargo stay with it.";
const copyLines = (ui: CanvasUI, text: string, w: number) =>
  ui.wrap(text, w - PAD * 2, 13, "body");
function layout(
  ui: CanvasUI,
  w: number,
  state: SharedEntryState,
  brief: boolean,
) {
  if (state.admitted) return { copy: [], status: [], height: 42 };
  const copy = brief ? [] : copyLines(ui, COPY, w);
  const note =
    state.message ||
    (state.ready
      ? "Choose when to leave your private space."
      : "Checking your account and ship…");
  const status = brief ? [note] : copyLines(ui, note, w);
  const both = state.reviewRequired && !brief;
  return {
    copy,
    status,
    height:
      PAD +
      (brief ? 0 : 26 + copy.length * 18 + 6) +
      status.length * 18 +
      8 +
      (both ? 80 : 36) +
      PAD,
  };
}
/** Height of the offer. A brief one is one line of status and the one button that can be
 * used; the explanation stays in the button's spoken name. */
export const sharedEntryHeight = (
  ui: CanvasUI,
  w: number,
  state: SharedEntryState,
  brief = false,
) => layout(ui, w, state, brief).height;
/** Explicit relocation action in the ordinary navigation panel. Returns its height. */
export function drawSharedEntry(
  ui: CanvasUI,
  rect: Omit<Rect, "h">,
  state: SharedEntryState,
  actions: SharedEntryActions,
  brief = false,
): number {
  const { copy, status, height } = layout(ui, rect.w, state, brief);
  const r = { ...rect, h: height };
  const x = r.x + PAD,
    w = r.w - PAD * 2;
  drawPlate(ui, r);
  if (state.admitted) {
    drawText(
      ui,
      `Shared system · ${state.contactCount} nearby ships`,
      x,
      r.y + 12,
      { size: 16, width: w },
    );
    return height;
  }
  let y = r.y + PAD;
  if (!brief) {
    drawText(ui, "Explore together", x, y, { size: 16, width: w });
    y += 26;
  }
  for (const line of copy) {
    drawText(ui, line, x, y, { size: 13, face: "body", color: palette.muted });
    y += 18;
  }
  if (copy.length) y += 6;
  for (const line of status) {
    drawText(ui, line, x, y, {
      size: 13,
      width: w,
      face: "body",
      color: state.message ? palette.gold : palette.muted,
    });
    y += 18;
  }
  y += 8;
  if (state.reviewRequired) {
    drawButton(
      ui,
      "shared-world-review",
      "Review current ship",
      { x, y, w, h: 36 },
      actions.review,
      { disabled: state.pending || !state.ready },
    );
    if (brief) return height;
    y += 44;
  }
  drawButton(
    ui,
    "shared-world-join",
    state.pending ? "Joining…" : "Join shared system",
    { x, y, w, h: 36 },
    actions.join,
    {
      disabled:
        !state.ready || !state.canJoin || state.pending || state.reviewRequired,
      pending: state.pending,
      variant: "primary",
      reason: state.message || undefined,
      description: "Join shared system. " + COPY,
    },
  );
  return height;
}
