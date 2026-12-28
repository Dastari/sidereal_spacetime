import { markerColors } from "../edge-markers";
import { drawShade, onPicture } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import { drawInputHint, hintWidth } from "../kit/display/input-hint";
import {
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { halo, palette, type CanvasUI } from "../toolkit";
import { LEAD_COLOR } from "./knowledge";
import { stateOf, timeColor, timeLeft, type QuestView } from "./quest-log";
import type { lessonKeys, QuestTrackerActions } from "./quest-tracker";

const SIGN = 42,
  LINE = 21,
  SMALL = 24,
  KEY = 27,
  EYE = 28;

/** On a wide screen the job stands at the upper right without a panel: what is next, under it whose
 * job that is. Of the others that are followed only the next step, of the rest their number. `keys`
 * are those that are still new to the player. Returns the height. */
export function drawNextStep(
  ui: CanvasUI,
  r: Rect,
  quests: readonly QuestView[],
  most = 3,
  keys: ReturnType<typeof lessonKeys> = [],
  act?: QuestTrackerActions,
): number {
  const followed = quests.filter((q) => q.tracked),
    jobs = followed.filter((q) => !q.idea),
    lead = jobs.find((q) => q.leads) ?? jobs[0],
    shown = [
      ...(lead ? [lead] : []),
      ...followed.filter((q) => q !== lead),
    ].slice(0, most),
    end = r.x + r.w,
    right = end - SIGN,
    room = r.w - SIGN,
    rest = quests.filter(
      (q) =>
        !shown.includes(q) && !q.idea && !q.failed && !q.id.startsWith("work:"),
    ),
    more = act && rest.length ? act : undefined;
  if (!shown.length && !more) return 0;
  const steps = shown.map((q) => {
    const step = q.ready || q.failed ? undefined : q.steps.find((s) => !s.done),
      count = step?.of ? `${step.have ?? 0} / ${step.of}` : "",
      main = q === lead,
      size = main ? 17 : 14,
      side = count ? textWidth(ui, count, size) + 10 : 0;
    return {
      ...{ q, main, count, size, side },
      routeWidth:
        q.leads && q.routeLength ? textWidth(ui, q.routeLength, 14) + 10 : 0,
      lines: clampLines(
        ui,
        step?.text ?? stateOf(q).text,
        room - side,
        main ? 2 : 1,
        size,
        "label",
      ).lines,
      left: main && !q.failed ? q.leftS : undefined,
      caps: main && q.lesson ? keys : [],
    };
  });
  const heightOf = ({ main, lines, left, caps }: (typeof steps)[number]) =>
      main
        ? lines.length * LINE +
          20 +
          (left === undefined ? 0 : 19) +
          (caps.length && caps.length * KEY + 6)
        : SMALL,
    height =
      steps.reduce((sum, s) => sum + heightOf(s) + 8, 0) +
      (more ? 26 + (more.more ? rest.length * EYE : 0) : 0),
    // Only as wide as the words are, so little of the picture is dark.
    wide = Math.max(
      140,
      ...steps.map(
        ({ q, main, lines, size, side, routeWidth }) =>
          SIGN +
          Math.max(
            side + Math.max(...lines.map((l) => textWidth(ui, l, size))),
            main
              ? Math.min(room, textWidth(ui, nameText(q.name), 14) + routeWidth)
              : 0,
          ),
      ),
    );
  // Right under the menu it is one ground with it, from the corner of the screen.
  const top = r.y < 110 ? 0 : r.y;
  drawShade(
    ui,
    { x: end - wide, y: top, w: wide, h: r.y + height - 8 - top },
    0.62,
  );
  const eye = (q: QuestView, x: number, y: number, press: () => void) => {
    const id = `tracker-eye-${q.id}`,
      lit = ui.hover === id || ui.focus === id;
    drawIcon(
      ui,
      { x: x + 6, y: y + 6, w: 16, h: 16 },
      q.tracked ? "eye" : "eye-off",
      { color: lit ? palette.text : palette.muted },
    );
    ui.hits.push({
      id,
      label: `${q.tracked ? "Stop following" : "Follow"} ${nameText(q.name)}`,
      rect: { x, y, w: EYE, h: EYE },
      action: press,
    });
  };
  onPicture(ui, undefined, () => {
    let y = r.y;
    for (const step of steps) {
      const { q, main, lines, count, size, side, left, caps } = step,
        h = heightOf(step),
        // Work that somebody has is no quest yet, and nothing to stop.
        own = act && !q.idea && !q.id.startsWith("work:") ? act : undefined,
        id = `tracker-${q.id}`,
        card = { x: end - wide - 8, y: y - 4, w: wide + 8, h: h + 4 },
        on =
          !!own &&
          (ui.hover === id ||
            ui.hover === `tracker-eye-${q.id}` ||
            ui.focus === id ||
            ui.keyboard),
        tone = q.failed
          ? palette.red
          : q.ready
            ? palette.green
            : main
              ? palette.text
              : palette.muted,
        owner = q.search ? LEAD_COLOR : palette.gold;
      if (own) {
        if (on && !ui.keyboard) {
          ui.ctx.fillStyle = alpha(palette.blue, 0.1);
          ui.ctx.fillRect(card.x, card.y, card.w, card.h);
        }
        ui.hits.push({
          id,
          label: `${nameText(q.name)}. Lead me there`,
          rect: card,
          action: () => own.choose(q.id),
        });
      }
      if (main) {
        // The sign of the star in the picture that leads there.
        const color =
            q.ready || q.failed
              ? tone
              : q.leads
                ? markerColors.objective
                : owner,
          c = ui.ctx,
          middle = y + (lines.length * LINE + 18) / 2;
        for (const [stroke, width] of [
          [halo().color, 5],
          [color, 2],
        ] as const) {
          c.beginPath();
          c.arc(end - 16, middle, 14, 0, Math.PI * 2);
          c.strokeStyle = stroke;
          c.lineWidth = width;
          c.stroke();
        }
        drawIcon(
          ui,
          { x: end - 24, y: middle - 8, w: 16, h: 16 },
          q.ready ? "check" : q.failed ? "close" : "star",
          { color },
        );
      }
      lines.forEach((line, i) =>
        drawText(ui, line, right - side, y + i * (main ? LINE : 0), {
          ...{ size, align: "right", color: tone },
        }),
      );
      if (count)
        drawText(ui, count, right, y, {
          ...{ size, align: "right", color: owner },
        });
      if (!main) {
        if (own && on) eye(q, card.x - EYE, y - 4, () => own.follow(q.id));
        y += h + 8;
        continue;
      }
      let at = y + lines.length * LINE;
      if (step.routeWidth)
        drawText(ui, q.routeLength!, right, at, {
          size: 14,
          align: "right",
          color: palette.muted,
        });
      drawText(ui, q.name, right - step.routeWidth, at, {
        ...{
          name: true,
          size: 14,
          align: "right",
          width: room - step.routeWidth,
          least: 12,
        },
        color: owner,
      });
      if (own && on) eye(q, card.x - EYE, y - 2, () => own.follow(q.id));
      at += 19;
      if (left !== undefined) {
        drawText(ui, timeLeft(left), right, at, {
          ...{ size: 14, align: "right", color: timeColor(left) },
        });
        at += 19;
      }
      at += 7;
      for (const [actions, does] of caps) {
        // The stick of a gamepad moves, whatever its buttons do.
        const hints =
            ui.inputModality === "gamepad" && actions.length > 1
              ? [{ pad: "ls" } as const]
              : actions.map((action) => ({ action })),
          used = hints.reduce(
            (sum, hint) => sum + hintWidth(ui, hint, 22) + 4,
            0,
          );
        let x =
          right -
          drawText(ui, does, right, at + 3, {
            ...{ size: 14, align: "right", color: palette.muted },
          }) -
          6 -
          used;
        for (const hint of hints)
          x += drawInputHint(ui, x, at, hint, { size: 22 }) + 4;
        at += KEY;
      }
      y += h + 8;
    }
    if (!more) return;
    const id = "tracker-more",
      lit = ui.hover === id || ui.focus === id,
      text = `${rest.length} more`;
    drawText(ui, text, right, y, {
      ...{ size: 14, align: "right" },
      color: lit ? palette.text : palette.muted,
    });
    drawIcon(
      ui,
      { x: end - 24, y, w: 16, h: 16 },
      more.more ? "chevron-up" : "chevron-down",
      { color: lit ? palette.text : palette.muted },
    );
    ui.hits.push({
      id,
      label: `${rest.length} more quests`,
      rect: { x: end - SIGN - 80, y: y - 5, w: SIGN + 80, h: 28 },
      action: more.toggleMore,
    });
    if (!more.more) return;
    y += 26;
    for (const q of rest) {
      drawText(ui, q.name, right, y + 5, {
        ...{ name: true, size: 14, least: 12, align: "right", width: room },
        color: q.search ? LEAD_COLOR : palette.text,
      });
      eye(q, end - EYE - 2, y, () => more.follow(q.id));
      y += EYE;
    }
  });
  return height;
}
