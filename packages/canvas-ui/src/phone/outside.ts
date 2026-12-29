import type { GameUIState } from "../index";
import { evaMeters } from "../eva-reserves";
import { drawShade } from "../kit/display/hud";
import { drawText, textWidth } from "../kit/display/text";
import { thumbButton } from "../kit/phone/thumb";
import type { Rect } from "../layout";
import { cardActions, drawPhoneTarget, targetCard } from "../target-card";
import { palette } from "../toolkit";
import {
  driftRect,
  press,
  rect,
  stripOnTop,
  type pads,
  type Play,
  type Reading,
} from "./play";

/** What the suit has left. The propellant is used up piece by piece, by whoever steers. */
export const suitReadings = (s: GameUIState): Reading[] =>
  evaMeters(s.eva?.reserves)
    .slice(1)
    .map(({ icon, current, max }) => {
      const part = current === undefined || !max ? undefined : current / max;
      return {
        ...{ icon, part, pieces: icon === "flame" },
        text: part === undefined ? "–" : Math.round(part * 100) + "%",
      };
    });

/** The strip of what is selected: over the thumbs, or on a short phone over the own place. Sideways and
 * with a weapon up the door in reach has that room. */
export function selectedRect(
  { ui, state: s, actions }: Play,
  a: Rect,
  door: boolean,
): Rect | undefined {
  const tall = a.h > a.w;
  if (
    !s.eva ||
    !s.objectDetails?.target ||
    !actions.target?.read() ||
    (door && (!tall || s.combat?.enabled))
  )
    return undefined;
  const width = Math.min(360, tall ? a.w : a.w - 310);
  return rect(
    a.x + (a.w - width) / 2,
    stripOnTop(ui, a) ? a.y + 114 : a.y + a.h - (tall ? 266 : 62),
    width,
    58,
  );
}

/** What only a body outside has: its drift, the stabiliser, the way home when it is lost, and what is
 * selected. */
export function outside(
  p: Play,
  a: Rect,
  { corner, reflect }: ReturnType<typeof pads>,
  /** Where the selected thing stands. */
  strip?: Rect,
) {
  const { ui, state: s, actions, controls } = p,
    eva = s.eva!,
    at = driftRect(a),
    /** Upright the choice of what to do here stands in the same row. */
    room = a.h > a.w && (p.tip?.rows.length ?? 0) > 1 ? a.w - 236 : at.w,
    words = eva.label.replace(/^EVA · /, ""),
    drift = /^(Free|Stabilised|Drifting)/.test(words),
    calm = drift && !eva.stranded,
    // A blocked airlock has no use button. Give its directions the drift
    // readout's protected space so a bearing cannot cover the distance.
    hatch =
      (drift || eva.walkingOnPad || words === "Stranded") &&
      !eva.beacon &&
      p.tip?.rows.length === 1 &&
      p.tip.rows[0];
  if (hatch && hatch.id === "airlock" && !hatch.allowed && hatch.why) {
    drawShade(ui, at, 0.6);
    drawText(ui, hatch.label, at.x, at.y, {
      size: 14,
      width: at.w,
      least: 12,
      color: palette.text,
    });
    drawText(ui, hatch.why, at.x, at.y + 15, {
      size: 14,
      width: at.w,
      least: 12,
      color: palette.gold,
    });
  } else {
    const size = 17;
    drawShade(
      ui,
      { ...at, w: Math.min(room, textWidth(ui, words, size)) },
      0.6,
    );
    drawText(ui, words, at.x, at.y + 5, {
      ...{ size, width: Math.min(room, at.w), least: 12 },
      color: calm ? palette.text : palette.gold,
    });
  }
  thumbButton(
    ui,
    "phone-steady",
    "Stabilise",
    "locate",
    corner(150, 133, 60, 56),
    () => press(controls, "stabilise"),
    { selected: !eva.free },
  );
  if (eva.beacon || eva.stranded)
    thumbButton(
      ui,
      "phone-beacon",
      eva.beacon ? "Cancel" : "Rescue",
      "siren",
      // Sideways the news of the game have that place.
      a.h > a.w
        ? corner(145, 199, 56, 58)
        : reflect(rect(a.x + 146, a.y + a.h - 194, 56, 54)),
      () => press(controls, "beacon"),
      { selected: eva.beacon },
    );
  const selected = strip && actions.target?.read();
  if (!selected) return;
  drawPhoneTarget(
    ui,
    strip,
    targetCard(
      s.objectDetails!,
      selected,
      cardActions(
        selected,
        (id) => actions.target?.choose(id),
        actions.target!.docking,
      ),
    ),
    actions.target!.readings(),
    { on: false, close: true, toggle: () => actions.objectDetails?.close() },
  );
}
