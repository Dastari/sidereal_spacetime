/** The lanes of a larger machine, side by side: what each makes, how far it is and why it stands
 * still. One of them is open in the window below. */
import { drawMeterBar } from "../kit/charts/meters";
import { isPressed, pushControl, targetSize } from "../kit/data/interaction";
import { drawItemSurface } from "../kit/data/paint";
import { drawIcon } from "../kit/display/icon";
import { drawText, toneColor } from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { cardLine } from "./card";
import { drawItemArt, type MachineArt } from "./parts";
import { MACHINE_STATES } from "./status";
import { machineProgress, type MachineView } from "./view";

export interface MachineLanes {
  /** One view for each lane, in the order of its belts. */
  readonly views: readonly MachineView[];
  /** The one that the window is about. */
  readonly shown: number;
  readonly pick: (lane: number) => void;
}
const GAP = 6;

/** Has an order, or a batch that it still finishes. */
export const laneBusy = (v: MachineView) =>
  !v.order || v.order.active || v.remainingMs !== undefined;
/** The state of a lane in a few words. */
export const laneLine = (v: MachineView) =>
  laneBusy(v) ? cardLine(v) : v.output.count ? "Goods to collect" : "No order";
export const laneColor = (v: MachineView) => {
  const tone = v.stop?.tone ?? MACHINE_STATES[v.state].tone;
  return !laneBusy(v) || tone === "neutral" ? palette.muted : toneColor(tone);
};

/** Draws them across `r` and returns the height that they took. */
export function drawLanes(
  ui: CanvasUI,
  id: string,
  r: Omit<Rect, "h">,
  { views, shown, pick }: MachineLanes,
  low: boolean,
  art: MachineArt = {},
) {
  // Two beside each other are as many as a phone has room for.
  const columns = r.w / views.length < 150 ? 2 : views.length;
  const h = targetSize(ui, low ? 40 : 50);
  const w = (r.w - GAP * (columns - 1)) / columns;
  views.forEach((v, i) => {
    const box = {
      x: r.x + (i % columns) * (w + GAP),
      y: r.y + Math.floor(i / columns) * (h + GAP),
      w,
      h,
    };
    const name = `Lane ${i + 1}`,
      key = `${id}-lane-${i + 1}`,
      line = laneLine(v),
      busy = laneBusy(v),
      color = laneColor(v);
    drawItemSurface(
      ui,
      box,
      {
        selected: i === shown,
        hovered: ui.hover === key,
        pressed: isPressed(ui, key),
      },
      { card: true },
    );
    const size = h - 18,
      x = box.x + size + 17,
      right = box.x + w - 9;
    drawItemArt(
      ui,
      { x: box.x + 9, y: box.y + 7, w: size, h: size },
      v.output.item,
      art,
      !busy,
    );
    const label = drawText(ui, name, x, box.y + 7, {
      size: 13,
      color: palette.muted,
    });
    drawText(ui, v.output.item.name, x + label + 8, box.y + 6, {
      name: true,
      size: 14,
      least: 11,
      width: right - x - label - 8,
      color: busy ? palette.text : palette.muted,
    });
    const y = box.y + h - (low ? 19 : 25);
    drawIcon(
      ui,
      { x, y, w: 13, h: 13 },
      busy ? MACHINE_STATES[v.state].icon : "clock",
      { color },
    );
    drawText(ui, line, x + 18, y, {
      size: 13,
      least: 11,
      color,
      width: right - x - 18,
    });
    drawMeterBar(
      ui,
      { x: box.x + 9, y: box.y + h - 6, w: w - 18, h: 3 },
      machineProgress(v),
      color,
    );
    pushControl(ui, {
      id: key,
      label: name,
      rect: box,
      action: () => pick(i),
      a11y: {
        role: "button",
        label: `${name}, ${v.output.item.name}`,
        description: line,
        selected: i === shown,
      },
    });
  });
  const rows = Math.ceil(views.length / columns);
  return rows * h + (rows - 1) * GAP;
}
