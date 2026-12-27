/**
 * What the inspect card shows of a target in space besides its facts: the state
 * in a word, the live readings, what is missing, and the docking control of a
 * station. The card stays one window; these are its parts.
 */
import type { CommsContact } from "./comms-window";
import type { DockingPanelActions, DockingPanelState } from "./docking-panel";
import { dockingChip, dockingRevision } from "./docking-panel";
import { drawTag, tagWidth } from "./kit/display/badge";
import { drawButton } from "./kit/display/button";
import {
  clampLines,
  drawText,
  nameText,
  textWidth,
  type KitTone,
} from "./kit/display/text";
import type { ActionTipRow } from "./kit/overlays/action-tip";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export { rangeLabel } from "./edge-markers";

export interface TargetReading {
  readonly label: string;
  readonly value: string;
}
/** What changes about a target while it is looked at, without its numbers. */
export interface TargetView {
  readonly id: string;
  /** Its state in a word or two. */
  readonly chip?: { readonly text: string; readonly tone: KitTone };
  /** What to do next, or why the first action cannot be done now. */
  readonly note?: string;
  readonly error?: string;
  readonly rows: readonly ActionTipRow[];
  /** A station: its berths and its docking control. */
  readonly docking?: DockingPanelState;
}
export interface TargetActions {
  /** Read each frame, so it must be cheap. */
  read(): TargetView | undefined;
  /** Its three numbers now. */
  readings(): readonly TargetReading[];
  choose(rowId: string): void;
  /** From a hint or the map. False: there is no such thing here. */
  select(id: string): boolean;
  /** The next target farther away, or the one before it. */
  step?(by: 1 | -1): void;
  /** Who can be called from the helm now, the nearest first. */
  contacts?(): readonly CommsContact[];
  /** One line while a place is near and not selected. A click selects it. */
  hint?(): TargetHint | undefined;
  docking: DockingPanelActions;
  /** Whether this player reads the whole window in flight and not only the card. */
  whole?: { read(): boolean; save(whole: boolean): void };
}
export interface TargetHint {
  readonly id: string;
  readonly name: string;
  /** What can be done there, or how the flight to the berth goes. */
  readonly text: string;
  /** For as long as it is true, not only when the place comes near. */
  readonly lasting?: boolean;
}

/** Changes when more than the numbers must be painted. */
export const targetRevision = (view: TargetView | undefined) =>
  view
    ? [
        view.id,
        view.chip?.text,
        view.note,
        view.error,
        ...view.rows.map((r) => `${r.id}${r.label}${r.key}${r.why}`),
        dockingRevision(view.docking, false),
      ].join("|")
    : "";
export const readingsRevision = (readings: readonly TargetReading[]) =>
  readings.map(({ label, value }) => label + value).join("|");

/** What kind of thing it is, with its state on the right. Returns its height. */
export function drawTargetKind(
  ui: CanvasUI,
  r: Rect,
  category: string,
  view: TargetView | undefined,
) {
  const chip =
    (view?.docking && dockingChip(view.docking)) ?? view?.chip ?? undefined;
  const side = chip ? Math.min(r.w * 0.6, tagWidth(ui, chip.text)) : 0;
  drawText(ui, category, r.x, r.y + 3, {
    size: 15,
    color: palette.blue,
    width: r.w - side - (side ? 10 : 0),
  });
  if (chip)
    drawTag(
      ui,
      "target-state",
      { x: r.x + r.w - side, y: r.y, w: side, h: 24 },
      chip.text,
      { tone: chip.tone },
    );
  return 30;
}

export const READINGS_H = 46;
/** Three numbers side by side. Only this part is painted while they run. */
export function drawTargetReadings(
  ui: CanvasUI,
  r: Rect,
  readings: readonly TargetReading[],
) {
  // As wide as each needs: a bearing is short, the way to a planet long.
  const widths = readings.map(
      ({ label, value }) =>
        Math.max(textWidth(ui, label, 13), textWidth(ui, value, 18, "number")) +
        8,
    ),
    spare =
      (r.w - widths.reduce((sum, w) => sum + w, 0)) /
      Math.max(1, readings.length);
  let x = r.x;
  readings.forEach(({ label, value }, i) => {
    const cell = widths[i]! + spare;
    drawText(ui, label, x, r.y, {
      size: 13,
      color: palette.muted,
      width: cell - 6,
    });
    drawText(ui, value, x, r.y + 17, {
      size: 18,
      face: "number",
      width: cell - 6,
    });
    x += cell;
  });
  return READINGS_H;
}

/** What to do next, and the answer of the server if it said no. */
export function drawTargetNote(
  ui: CanvasUI,
  r: Rect,
  view: TargetView | undefined,
) {
  let y = r.y;
  const words = (text: string | undefined, color: string) => {
    if (!text) return;
    for (const line of clampLines(ui, text, r.w, 3, 16, "label").lines) {
      drawText(ui, line, r.x, y, { size: 16, color });
      y += 21;
    }
    y += 4;
  };
  words(view?.note, palette.text);
  // The docking controls show their own.
  if (!view?.docking) words(view?.error, palette.red);
  return y - r.y;
}

/** Near a place that is not selected: one line, and a click selects it. */
export function drawTargetHint(
  ui: CanvasUI,
  at: { x: number; y: number; w: number },
  hint: TargetHint,
  select: () => void,
): Rect {
  const h = ui.pointerType === "touch" ? 44 : 34,
    text = `${nameText(hint.name)} · ${hint.text}`,
    w = Math.min(at.w, textWidth(ui, text, 15) + 52),
    r = { x: at.x, y: at.y, w, h };
  // The guns do not aim through it.
  ui.panels.push(r);
  drawButton(ui, "target-hint", text, r, select, {
    fontSize: 15,
    icon: "scan",
  });
  return r;
}
