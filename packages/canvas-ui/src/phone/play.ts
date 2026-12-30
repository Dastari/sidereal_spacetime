import type { GameUIState, GameUIActions, ObjectTipState } from "../index";
import type { Message } from "../message-line";
import type { InventoryItem } from "../inventory";
import type { PlayerControls } from "../input/controls";
import type { ActionId } from "../input/actions";
import { overlaps, type Rect } from "../layout";
import { markerBounds, type BearingMarker } from "../edge-markers";
import { placeReadout } from "../fire-control";
import { uiTheme } from "@sidereal/ui/theme";
import type { TouchLayout } from "../input/touch-controls";
import { drawShade, type AlarmPlace } from "../kit/display/hud";
import { drawRingGauge, type RingGaugeState } from "../kit/display/ring-gauge";
import type { RingTimer } from "../kit/display/ring-timer";
import { healthColor } from "../eva-reserves";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { alpha, drawText, textWidth } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import { room } from "../kit/phone/frame";
import { thumbButton, thumbSign } from "../kit/phone/thumb";

export type Play = {
  ui: CanvasUI;
  state: GameUIState;
  controls: PlayerControls;
  actions: GameUIActions;
  menu: () => void;
  map?: () => void;
  /** `ready`: so many can be handed in. */
  quests?: { open: () => void; ready: number };
  tip?: ObjectTipState;
  quick?: (i: number) => InventoryItem | undefined;
  /** Draws the message of the moment there. Nothing to say: false. */
  say: (area: Rect, extra?: readonly Message[]) => boolean;
  /** Draws what must be seen at once at the first of these places that no target has. */
  alarm?: (...places: AlarmPlace[]) => void;
  /** Draws what the followed quest asks for next there, while there is nothing to say. */
  goal?: (area: Rect) => void;
};
/** The three signs at the top right with their gaps: quests, map and menu. */
export const SIGNS = 168;
/** The narrowest phones have no room for three beside the readings: the menu has the quests first. */
const threeSigns = (a: Rect) => a.w >= 320;
const signsWidth = (a: Rect) => (threeSigns(a) ? SIGNS : SIGNS - 58);
export const rect = (x: number, y: number, w: number, h = w): Rect => ({
  x,
  y,
  w,
  h,
});
/** The own ship or person is in the middle of the picture. Nothing may stand on it. */
export const OWN_PLACE = 84;
export const ownPlace = (ui: Pick<CanvasUI, "width" | "height">) =>
  rect(
    (ui.width - OWN_PLACE) / 2,
    (ui.height - OWN_PLACE) / 2,
    OWN_PLACE,
    OWN_PLACE,
  );
/** An upright phone too short for the target strip between the own ship and the thumbs. The strip goes
 * to the top then, and what stands there moves down by this. */
export const STRIP_ROOM = 58;
export const stripOnTop = (ui: CanvasUI, a = room(ui)) => {
  const own = ownPlace(ui);
  return a.h > a.w && a.y + a.h - 208 - STRIP_ROOM < own.y + own.h;
};
export function pads(area: Rect, left: boolean, size: number) {
  const { x, y, w, h } = area,
    b = y + h;
  const reflect = (r: Rect) => (left ? { ...r, x: x * 2 + w - r.x - r.w } : r);
  const corner = (dx: number, dy: number, width: number, height = width) =>
    reflect(rect(x + w - dx, b - dy, width, height));
  const r = Math.max(48, Math.min(62, 54 * size));
  const stick = reflect(rect(x + 66 - r, b - 68 - r, r * 2));
  const fire = corner(82, 96, 82);
  return {
    corner,
    reflect,
    fire,
    stick: { x: stick.x + r, y: stick.y + r, r },
    stickZone: reflect(rect(x, b - 136, 145, 136)),
  };
}
export function layout(
  ui: CanvasUI,
  controls: PlayerControls,
  armed: boolean,
  state: GameUIState,
  docked: boolean,
): TouchLayout {
  const { leftHanded, touchSize } = controls.bindings.settings;
  const { stick, stickZone, fire, corner } = pads(
    room(ui),
    leftHanded,
    touchSize,
  );
  const buttons: TouchLayout["buttons"][number][] = [];
  if (armed && !docked)
    buttons.push({
      id: "fire",
      x: fire.x + 41,
      y: fire.y + 41,
      r: 41,
      rect: fire,
    });
  if (!docked && state.seated && !state.interior) {
    if (state.shipHud?.afterburner) {
      const boost = corner(150, 70, 60, 56);
      buttons.push({
        id: "afterburner",
        x: boost.x + 30,
        y: boost.y + 28,
        r: 28,
        rect: boost,
      });
    }
    const brake = corner(156, 134, 60, 56);
    buttons.push({
      id: "brake",
      x: brake.x + 30,
      y: brake.y + 28,
      r: 28,
      rect: brake,
    });
  }
  return { stick, stickZone, buttons };
}
/** The size in which a label is whole, rather a little smaller on a narrow phone. */
export const wholeSize = (
  ui: CanvasUI,
  label: string,
  width: number,
  size: number,
) => {
  while (size > 12 && textWidth(ui, label, size, "label") > width) size--;
  return size;
};
/** What stands beside the ring at the top left: a sign, words, and how much is left. */
export interface Reading {
  readonly icon: KitIcon;
  readonly color?: string;
  readonly text: string;
  /** Short warning instead of the bar, leaving room for the figure and flow arrow. */
  readonly warning?: string;
  readonly part?: number;
  /** What is used up piece by piece: a pale bar in pieces, so it is never taken for the air. */
  readonly pieces?: boolean;
}
/** The own person or ship: the ring of the wide screen, small. */
export interface Own extends Pick<RingGaugeState, "part" | "sign" | "faces"> {
  readonly text: string;
}
const PIECES = 6;
export function instruments(p: Play, own: Own, readings: readonly Reading[]) {
  const { ui, state } = p,
    a = room(ui),
    right = a.x + a.w,
    width = Math.min(252, a.w - signsWidth(a)),
    tight = readings.length >= 4 && width < 210,
    ring = tight ? (width < 174 ? 40 : 44) : 58,
    x = a.x + ring + (tight ? 0 : 6),
    step = (a.x + width - x) / readings.length,
    /** On a narrow phone: the sign stands over its figure. */
    over =
      step < 58 || readings.some((r) => textWidth(ui, r.text, 12) > step - 30),
    beside = over ? 0 : 23,
    /** Quiet while it is well, as on the wide screen. */
    tone = (part = 1) =>
      part <= 0.25 ? palette.red : part <= 0.5 ? palette.gold : palette.muted;
  // Strong enough for a white room.
  drawShade(ui, rect(a.x, a.y - 6, width, 54), 0.86);
  const color = healthColor(own.part),
    gauge = drawRingGauge(
      ui,
      { x: a.x - 3, y: a.y - 4 + (58 - ring) / 2, w: ring, h: ring },
      { ...own, color },
    );
  drawText(ui, own.text, gauge.x, gauge.y - 10, {
    ...{
      size: 17,
      align: "center",
      width: Math.max(22, 2 * gauge.radius - 2),
      least: 11,
    },
    color: own.part !== undefined && own.part <= 0.5 ? color : palette.text,
  });
  // All in one size, the largest in which each of them fits.
  let size = 16;
  while (
    size > (tight ? 11 : 12) &&
    readings.some(({ text }) => textWidth(ui, text, size) > step - 7 - beside)
  )
    size--;
  readings.forEach(({ icon, text, part, pieces, color, warning }, i) => {
    const at = x + i * step,
      mark = color ?? tone(part);
    drawIcon(ui, rect(at, a.y + (over ? -2 : 9), over ? 15 : 18), icon, {
      color: mark,
    });
    drawText(ui, text, at + beside, a.y + (over ? 14 : 9) + (16 - size) / 2, {
      ...{ size, width: step - (tight ? 0 : over ? 3 : 5) - beside, least: 11 },
      color: mark === palette.muted ? palette.text : mark,
    });
    if (warning) {
      drawText(ui, warning, at, a.y + 30, {
        size: 11,
        color: mark,
        width: step - 3,
      });
      return;
    }
    if (part === undefined || !Number.isFinite(part)) return;
    const c = ui.ctx,
      long = step - 14;
    c.fillStyle = alpha(uiTheme.surface.scrim, 0.7);
    c.fillRect(at - 1, a.y + 33, long + 2, 6);
    c.fillStyle = alpha(palette.text, 0.24);
    c.fillRect(at, a.y + 34, long, 4);
    c.fillStyle =
      mark !== palette.muted ? mark : pieces ? palette.text : palette.blue;
    c.fillRect(at, a.y + 34, long * Math.max(0, Math.min(1, part)), 4);
    if (!pieces) return;
    c.fillStyle = uiTheme.surface.scrim;
    for (let cut = 1; cut < PIECES; cut++)
      c.fillRect(at + (long * cut) / PIECES - 1, a.y + 34, 2, 4);
  });
  const ready = p.quests?.ready,
    three = !!p.quests && threeSigns(a);
  if (three)
    thumbSign(
      ...([ui, "quests", "task-list"] as const),
      ready ? `Quests, ${ready} can be handed in` : "Quests",
      ...([rect(right - 164, a.y, 48), p.quests!.open] as const),
    );
  if (p.map)
    thumbSign(ui, "map", "star-map", "Map", rect(right - 106, a.y, 48), p.map);
  thumbSign(ui, "menu", "menu", "Menu", rect(right - 48, a.y, 48), p.menu);
  if (ready) {
    const c = ui.ctx;
    c.beginPath();
    c.arc(right - (three ? 126 : 10), a.y + 11, 5, 0, Math.PI * 2);
    c.fillStyle = palette.green;
    c.fill();
  }
  return a;
}
export function press(controls: PlayerControls, id: ActionId) {
  controls.touchDown(id);
  controls.touchUp(id);
}
export function trigger(p: Play, r: Rect, timer?: RingTimer) {
  thumbButton(
    p.ui,
    "phone-fire",
    "Fire",
    "crosshair",
    r,
    () => press(p.controls, "fire"),
    { danger: true, pressed: p.controls.isHeld("fire"), timer },
  );
}

/** Whether the speed can be read there. An upright phone has messages in that row too. */
export const speedShown = (a: Rect, speed: Rect) =>
  speed.w >= (a.h > a.w ? 118 : 84);
export function speedRect(a: Rect, onTop = false) {
  const tall = a.h > a.w;
  return rect(
    a.x + (tall ? 102 : 262),
    a.y + (onTop ? 129 : tall ? 63 : 3),
    // Sideways the seat stands between it and the signs.
    Math.min(206, tall ? a.w - 186 : a.w - 270 - SIGNS - 72),
    42,
  );
}

/** Outside: how the body drifts, and before that what is wrong with the suit. Beside the chat. */
export const driftRect = (a: Rect) =>
  a.h > a.w
    ? rect(a.x + 62, a.y + 66, Math.min(230, a.w - 62), 30)
    : rect(a.x + 62, a.y + 60, 200, 30);

/** The way to the chat stands under the readings: on foot by itself, at the helm in the row of the speed. */
export function chatRect(ui: CanvasUI, seated: boolean): Rect {
  const a = room(ui);
  // Sideways the thumbs begin close under it.
  if (a.w > a.h) return rect(a.x, a.y + 54, 52, 44);
  const down = !seated ? 58 : stripOnTop(ui, a) ? 126 : 60;
  return rect(a.x, a.y + down, 52, 48);
}

export function zones(
  ui: CanvasUI,
  controls: PlayerControls,
  { seated, eva }: Pick<GameUIState, "seated" | "eva">,
) {
  const a = room(ui);
  const { leftHanded, touchSize } = controls.bindings.settings;
  const speed = speedRect(a, stripOnTop(ui, a));
  return [
    ownPlace(ui),
    ...(seated && speedShown(a, speed) ? [speed] : []),
    ...(eva ? [driftRect(a)] : []),
    rect(a.x, a.y, Math.min(252, a.w - signsWidth(a)), 50),
    chatRect(ui, seated),
    pads(a, leftHanded, touchSize).stickZone,
  ];
}

/** The expanded orders can fill the entire column beneath a bearing.
 * Only when there is no free height, try the nearest gap beside it. */
export function clearMarkers(
  ui: CanvasUI,
  placed: (BearingMarker & { x: number; y: number })[],
  avoid: readonly Rect[],
) {
  for (const mark of placed) {
    const box = markerBounds(mark);
    if (!avoid.some((r) => overlaps(r, box))) continue;
    // The default two-line box can be wider than either side of a small
    // phone. Fit the actual text plates, retaining room for the range.
    if (mark.lines?.length) {
      box.w = Math.max(
        80,
        ...mark.lines.map((line) => textWidth(ui, line, 14) + 12),
      );
      box.x = mark.x - box.w / 2;
    }
    const taken = [
      ...avoid,
      ...placed.filter((m) => m !== mark).map(markerBounds),
    ];
    const free = placeReadout(mark, box, taken, ui.width, ui.height);
    if (free) {
      mark.x += free.x - box.x;
      mark.y += free.y - box.y;
    }
  }
}
