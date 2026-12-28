/** What a machine is doing, for a player who stands near it or aims at it. */
import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import {
  drawInputHint,
  hintWidth,
  type InputHint,
} from "../kit/display/input-hint";
import { drawMeterBar } from "../kit/charts/meters";
import { drawText, textWidth, toneColor } from "../kit/display/text";
import { pushControl } from "../kit/data/interaction";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { drawMachineArt, drawItemArt, type MachineArt } from "./parts";
import { inSentence, lengthText, MACHINE_STATES } from "./status";
import { machineProgress, type MachineView } from "./view";

export const MACHINE_CARD = { w: 332, h: 104 } as const;

/** The state in one line. The window has the advice. */
export function cardLine(v: MachineView) {
  if (v.pending) return v.pending;
  // A card is narrow: what is missing says enough.
  if (v.stop) return v.stop.title.replace(/ is arriving$/, "");
  if (v.state !== "working") return MACHINE_STATES[v.state].label;
  const left =
    v.remainingMs === undefined ? "" : lengthText(v.remainingMs / 1000);
  if (v.order?.active && v.order.batches > 1)
    return `Batch ${Math.min(v.order.batches, v.order.done + 1)} of ${v.order.batches}${left && ` · ${left}`}`;
  return left ? `Working · ${left} left` : "Working";
}

/** Name, product, one status line and progress. With a key hint it is a readout
 * that clicks pass through; with `open` the whole card can be tapped. */
export function drawMachineCard(
  ui: CanvasUI,
  id: string,
  r: Rect,
  v: MachineView,
  options: {
    readonly art?: MachineArt;
    /** Key that opens the window. */
    readonly hint?: InputHint;
    readonly open?: () => void;
  } = {},
) {
  const { hint, open } = options,
    art = options.art ?? {};
  const look = MACHINE_STATES[v.state];
  const tone = v.stop?.tone ?? look.tone;
  const color = tone === "neutral" ? palette.muted : toneColor(tone);
  drawPlate(ui, r, {
    passive: !open,
    accent: v.stop && tone !== "primary" ? color : undefined,
  });
  const x = r.x + 14,
    right = r.x + r.w - 14;
  const box = { x, y: r.y + 12, w: 54, h: 46 };
  drawMachineArt(ui, box, v, art);

  const left = box.x + box.w + 10;
  drawText(ui, v.name, left, r.y + 12, {
    name: true,
    size: 16,
    width: right - left,
  });
  drawItemArt(ui, { x: left, y: r.y + 36, w: 20, h: 20 }, v.output.item, art);
  drawText(ui, `Makes ${inSentence(v.output.item.name)}`, left + 25, r.y + 38, {
    size: 14,
    color: palette.muted,
    width: right - left - 25,
  });

  const y = r.y + 67;
  let end = right;
  if (hint || open) {
    const label = "Open";
    end -= textWidth(ui, label, 14) + 6;
    drawText(ui, label, right, y + 1, { size: 14, align: "right" });
    if (hint && !open) {
      end -= hintWidth(ui, hint, 20);
      drawInputHint(ui, end, y - 2, hint, { size: 20 });
    } else {
      end -= 14;
      drawIcon(ui, { x: end, y: y + 1, w: 14, h: 14 }, "expand", {
        color: palette.blue,
      });
    }
    end -= 10;
  }
  const line = cardLine(v);
  const room = end - x - 23;
  if (v.pending) ui.spinner({ x, y, w: 16, h: 16 });
  else drawIcon(ui, { x, y, w: 16, h: 16 }, look.icon, { color });
  drawText(ui, line, x + 23, y, {
    size: 15,
    least: 13,
    color: v.pending || tone === "primary" ? palette.text : color,
    width: room,
  });
  // Between two batches the bar is empty, not gone, so nothing jumps.
  drawMeterBar(
    ui,
    { x, y: r.y + r.h - 14, w: right - x, h: 4 },
    machineProgress(v),
    color,
  );

  if (open)
    pushControl(ui, {
      id,
      label: `Open ${v.name}`,
      rect: r,
      action: open,
      a11y: {
        role: "button",
        label: `Open ${v.name}`,
        description: line,
      },
    });
}
