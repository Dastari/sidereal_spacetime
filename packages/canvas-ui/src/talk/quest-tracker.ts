import type { ActionId } from "../input/actions";
import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import { drawInputHint } from "../kit/display/input-hint";
import {
  alpha,
  clampLines,
  drawText,
  nameText,
  textWidth,
} from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette } from "../toolkit";
import { markerColors, objectiveStar } from "../edge-markers";
import { LEAD_COLOR } from "./knowledge";
import { type QuestView, stateOf, timeColor, timeLeft } from "./quest-log";

/** What somebody has to press who has never played, by where they are. */
export const lessonKeys = (at: {
  readonly helm: boolean;
  /** The deck is in the picture, not the ship from outside. */
  readonly deck: boolean;
  /** Floating outside in a suit. */
  readonly outside?: boolean;
  readonly mouse?: boolean;
  /** The autopilot can fly to what is selected: what its key does. */
  readonly fly?: string;
  /** No station has been asked yet, and one can be called. */
  readonly call?: boolean;
  /** At the berth: there is nothing left to fly. */
  readonly docked?: boolean;
  /** The station moves the ship, into its berth or out of it: no key does anything. */
  readonly held?: boolean;
  /** The station can fly the ship in, or does so. Then any flight key takes over, so none is named. */
  readonly control?: "offered" | "flies";
}): readonly (readonly [actions: readonly ActionId[], does: string])[] =>
  at.helm && at.docked
    ? [[["interact"], "Leave the helm"]]
    : at.helm && at.held
      ? []
      : at.helm
        ? [
            ...(at.deck ? ([[["view"], "Look outside"]] as const) : []),
            ...(at.fly ? ([[["autopilot"], at.fly]] as const) : []),
            ...(at.call ? ([[["comms"], "Call the station"]] as const) : []),
            ...(at.control === "offered"
              ? ([[["interact"], "Dock for me"]] as const)
              : []),
            ...(at.control === "flies"
              ? []
              : ([
                  [["forward", "back"], "Forward, back"],
                  [["left", "right"], "Turn"],
                ] as const)),
            ...(at.deck ? [] : ([[["view"], "Look inside"]] as const)),
          ]
        : [
            [["forward", "left", "back", "right"], at.outside ? "Fly" : "Walk"],
            [
              ["interact"],
              at.mouse
                ? at.outside
                  ? "Point at the hatch"
                  : "Point and use"
                : at.outside
                  ? "Go in at a hatch"
                  : "Use",
            ],
          ];

/** The numbers of the followed quests that run while nothing else happens: the way and the time left. */
export const questNumbers = (quests: readonly QuestView[]) =>
  quests
    .filter((q) => q.tracked)
    .map(
      ({ routeLength, leftS }) =>
        `${routeLength}:${leftS !== undefined && Math.floor(leftS)}`,
    )
    .join("|");
/** Changes when the tracker or the notice has to be painted again for more than `questNumbers`. */
export const questRevision = (
  quests: readonly QuestView[],
  notice?: QuestNoticeView,
) =>
  [
    notice && `${notice.title}:${notice.detail}`,
    ...quests
      .filter((q) => q.tracked)
      .map(({ id, steps, ready, failed, leftS, idea, leads, routeLength }) =>
        [
          leads,
          !!routeLength,
          idea ? steps[0]?.text : id,
          steps.map((s) => `${s.done}${s.have}`).join(),
          ready,
          failed,
          leftS !== undefined,
        ].join(":"),
      ),
    // Those without a card are counted and named under the others.
    ...quests.filter((q) => !q.tracked && !q.failed).map((q) => q.id),
  ].join("|");
/** What can be done at the edge of the screen itself. Without it the cards let every click through. */
export interface QuestTrackerActions {
  follow(id: string): void;
  /** The marker leads to this one from now on. */
  choose(id: string): void;
  /** The names of those that are not followed are shown under the cards. */
  readonly more: boolean;
  toggleMore(): void;
}
const EYE = 30;
function drawEye(
  ui: CanvasUI,
  q: QuestView,
  x: number,
  y: number,
  press: () => void,
) {
  const id = `tracker-eye-${q.id}`,
    lit = ui.hover === id || ui.focus === id;
  drawIcon(
    ui,
    { x: x + 7, y: y + 7, w: 16, h: 16 },
    q.tracked ? "eye" : "eye-off",
    { color: lit ? palette.text : palette.muted },
  );
  ui.hits.push({
    id,
    label: `${q.tracked ? "Stop following" : "Follow"} ${nameText(q.name)}`,
    rect: { x, y, w: EYE, h: EYE },
    action: press,
  });
}
/** The followed quests at the edge of the screen: the name and what is next, nothing more. A small
 * screen has room for `most` of them. The first job shows `keys` too. */
export function drawQuestTracker(
  ui: CanvasUI,
  r: Rect,
  quests: readonly QuestView[],
  most = 3,
  keys: ReturnType<typeof lessonKeys> = [],
  act?: QuestTrackerActions,
) {
  const LINE = 18,
    KEY = 29,
    followed = quests.filter((q) => q.tracked),
    shown = followed.slice(0, most),
    // With one alone it is plain where the marker leads.
    several = followed.filter((q) => !q.idea).length > 1;
  let y = r.y;
  for (const q of shown) {
    const step = q.ready || q.failed ? undefined : q.steps.find((s) => !s.done),
      left = q.failed ? undefined : q.leftS,
      count = step?.of ? `${step.have ?? 0} / ${step.of}` : "",
      side = count ? textWidth(ui, count, 14) + 10 : 0,
      { lines } = clampLines(
        ui,
        step?.text ?? stateOf(q).text,
        r.w - 28 - side,
        3,
        14,
        "label",
      );
    if (q.idea) {
      const h = 18 + lines.length * LINE;
      drawPlate(
        ui,
        { x: r.x, y, w: r.w, h },
        { accent: palette.line, passive: true },
      );
      lines.forEach((line, i) =>
        drawText(ui, line, r.x + 14, y + 9 + i * LINE, {
          size: 14,
          color: palette.muted,
        }),
      );
      y += h + 8;
      continue;
    }
    const tone = q.failed
        ? palette.red
        : q.ready
          ? palette.green
          : palette.text,
      // Work that somebody has is no quest yet, and nothing to stop.
      own = act && !q.id.startsWith("work:") ? act : undefined,
      star = several && q.leads ? 16 : 0,
      caps = q.lesson ? keys : [],
      text = 40 + (lines.length + (left === undefined ? 0 : 1)) * LINE,
      h = text + (caps.length && caps.length * KEY + 5);
    drawPlate(
      ui,
      { x: r.x, y, w: r.w, h },
      {
        accent:
          q.ready || q.failed ? tone : q.search ? LEAD_COLOR : palette.gold,
        passive: !own,
      },
    );
    if (own) {
      const id = `tracker-${q.id}`,
        card = { x: r.x, y, w: r.w, h };
      if (ui.hover === id || ui.focus === id) {
        ui.ctx.fillStyle = alpha(palette.blue, 0.12);
        ui.ctx.fillRect(card.x + 2, card.y + 2, card.w - 4, card.h - 4);
      }
      ui.hits.push({
        id,
        label: `${nameText(q.name)}. Lead me there`,
        rect: card,
        action: () => own.choose(q.id),
      });
      drawEye(ui, q, r.x + r.w - EYE - 2, y + 1, () => own.follow(q.id));
    }
    if (star) {
      const c = ui.ctx;
      c.save();
      c.translate(r.x + 20, y + 17);
      c.scale(0.7, 0.7);
      c.beginPath();
      objectiveStar(c);
      c.fillStyle = markerColors.objective;
      c.fill();
      c.restore();
    }
    const route = q.leads && q.routeLength;
    const end = r.x + r.w - 12 - (own ? EYE - 8 : 0);
    if (route)
      drawText(ui, route, end, y + 9, {
        size: 14,
        align: "right",
        color: palette.muted,
      });
    drawText(ui, q.name, r.x + 14 + star, y + 8, {
      name: true,
      size: 16,
      color: q.search ? LEAD_COLOR : palette.gold,
      width:
        end - r.x - 14 - star - (route ? textWidth(ui, route, 14) + 10 : 0),
      least: 13,
    });
    lines.forEach((line, i) =>
      drawText(ui, line, r.x + 14, y + 31 + i * LINE, {
        size: 14,
        color: tone,
      }),
    );
    if (left !== undefined)
      drawText(ui, timeLeft(left), r.x + 14, y + 31 + lines.length * LINE, {
        size: 14,
        color: timeColor(left),
      });
    if (count)
      drawText(ui, count, r.x + r.w - 12, y + 31, {
        size: 14,
        align: "right",
        color: palette.gold,
      });
    caps.forEach(([actions, does], i) => {
      const x = r.x + 14,
        at = y + text + i * KEY,
        // The stick of a gamepad moves, whatever its buttons do.
        hints =
          ui.inputModality === "gamepad" && actions.length > 1
            ? [{ pad: "ls" } as const]
            : actions.map((action) => ({ action }));
      let used = 0;
      for (const hint of hints)
        used += drawInputHint(ui, x + used, at, hint, { size: 24 }) + 5;
      used -= 5;
      drawText(ui, does, x + used + 10, at + 4, {
        size: 14,
        color: palette.muted,
        width: r.w - 38 - used,
      });
    });
    y += h + 8;
  }
  return y - r.y + (act ? drawMore(ui, { ...r, y }, quests, shown, act) : 0);
}
/** Everything that has no card: one line that opens into their names, each with its eye. */
function drawMore(
  ui: CanvasUI,
  r: Rect,
  quests: readonly QuestView[],
  shown: readonly QuestView[],
  act: QuestTrackerActions,
) {
  const rest = quests.filter(
    (q) =>
      !shown.includes(q) && !q.idea && !q.failed && !q.id.startsWith("work:"),
  );
  if (!rest.length) return 0;
  const id = "tracker-more",
    h = 28;
  drawPlate(
    ui,
    { x: r.x, y: r.y, w: r.w, h: h + (act.more ? rest.length * EYE + 4 : 0) },
    { accent: palette.line },
  );
  drawText(ui, `${rest.length} more`, r.x + 14, r.y + 6, {
    size: 14,
    color: ui.hover === id ? palette.text : palette.muted,
  });
  drawIcon(
    ui,
    { x: r.x + r.w - 24, y: r.y + 6, w: 16, h: 16 },
    act.more ? "chevron-up" : "chevron-down",
    { color: palette.muted },
  );
  ui.hits.push({
    id,
    label: `${rest.length} more quests`,
    rect: { x: r.x, y: r.y, w: r.w, h },
    action: act.toggleMore,
  });
  if (!act.more) return h + 8;
  rest.forEach((q, i) => {
    const y = r.y + h + i * EYE;
    drawText(ui, q.name, r.x + 14, y + 6, {
      ...{ name: true, size: 14, least: 12, width: r.w - 28 - EYE },
      color: q.search ? LEAD_COLOR : palette.text,
    });
    drawEye(ui, q, r.x + r.w - EYE - 2, y, () => act.follow(q.id));
  });
  return h + rest.length * EYE + 12;
}

export interface QuestNoticeView {
  readonly title: string;
  readonly detail: string;
  /** On the clock of `performance.now()`. */
  readonly until: number;
  /** It ended badly. */
  readonly failed?: boolean;
}
