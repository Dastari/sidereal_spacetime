import { markerColors, objectiveStar } from "../edge-markers";
import { drawPlate } from "../kit/display/hud";
import { clampLines, drawText, nameText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import {
  type QuestView,
  stateOf,
  timeColor,
  timeLeft,
} from "../talk/quest-log";
import { palette, type CanvasUI } from "../toolkit";

/** What the marker leads to: a phone has room for this one only. Thoughts of what could be done stay
 * in the quest log. */
export const goalOf = (quests: readonly QuestView[] = []) => {
  const followed = quests.filter((q) => q.tracked && !q.idea);
  return followed.find((q) => q.leads) ?? followed[0];
};
/** The least height that shows what to do next, in one line, and that shows two. */
export const GOAL_LEAST = 24,
  GOAL_TWO = 44;
/** What to do next, where the game speaks while it has nothing to say. A press opens the quest log.
 * The smallest phones (568 px high) get closer lines, and one line where even that has no room. */
export function goalLine(
  ui: CanvasUI,
  area: Rect,
  q: QuestView,
  open?: () => void,
): Rect {
  const step = q.ready || q.failed ? undefined : q.steps.find((s) => !s.done),
    left = q.failed ? undefined : q.leftS,
    low = area.h < GOAL_TWO,
    side = [
      step?.of ? `${step.have ?? 0}${low ? "/" : " / "}${step.of}` : "",
      left === undefined ? "" : timeLeft(left),
      q.leads ? (q.routeLength ?? "") : "",
    ]
      .filter(Boolean)
      .slice(0, low ? 1 : 2),
    sideW = Math.max(0, ...side.map((t) => textWidth(ui, t, 14))),
    w = Math.min(area.w, 380),
    textX = low ? 25 : 34,
    room = w - textX - 8 - (sideW ? sideW + (low ? 6 : 10) : 0),
    pitch = area.h < 52 ? 17 : 19,
    text = step?.text ?? stateOf(q).text,
    // One line: a little smaller before it is cut.
    size =
      [15, 14, 13, 12].find((at) => !low || textWidth(ui, text, at) <= room) ??
      12,
    { lines } = clampLines(ui, text, room, low ? 1 : 2, size, "label"),
    rows = Math.max(lines.length, side.length),
    box = {
      ...{ x: area.x, y: area.y, w },
      h: low ? GOAL_LEAST : Math.max(GOAL_TWO, 2 * pitch - 24 + rows * pitch),
    },
    top = (i: number, of: number) =>
      box.y + (box.h - of * pitch) / 2 + 1 + i * pitch,
    id = "phone-goal";
  drawPlate(ui, box, {
    accent: q.failed ? palette.red : q.ready ? palette.green : palette.gold,
    passive: true,
  });
  const c = ui.ctx;
  c.save();
  c.translate(box.x + (low ? 14 : 19), box.y + box.h / 2);
  c.scale(low ? 0.7 : 0.85, low ? 0.7 : 0.85);
  c.beginPath();
  objectiveStar(c);
  c.fillStyle = markerColors.objective;
  c.fill();
  c.restore();
  lines.forEach((line, i) =>
    drawText(ui, line, box.x + textX, top(i, lines.length), {
      ...{ size, width: room },
      color: q.failed ? palette.red : palette.text,
    }),
  );
  side.forEach((word, i) =>
    drawText(ui, word, box.x + w - 10, top(i, side.length), {
      ...{ size: 14, align: "right" },
      color:
        left !== undefined && word === timeLeft(left)
          ? timeColor(left)
          : palette.gold,
    }),
  );
  if (open)
    ui.hits.push({
      id,
      label: `${nameText(q.name)}. ${text}`,
      rect: box,
      action: open,
    });
  return box;
}
