import type { GameUIState, GameUIActions, ObjectTipState } from "../index";
import type { Message } from "../message-line";
import type { InventoryItem } from "../inventory";
import type { PlayerControls } from "../input/controls";
import type { ActionId } from "../input/actions";
import { overlaps, type Rect } from "../layout";
import { markerBounds, type BearingMarker } from "../edge-markers";
import {
  reticleLayout,
  type FramedMarker,
  type TrackedMarker,
} from "../target-reticle";
import { placeReadout } from "../fire-control";
import type { TouchLayout } from "../input/touch-controls";
import { drawPlate } from "../kit/display/hud";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { drawMeterBar } from "../kit/charts/meters";
import { drawIconButton } from "../kit/display/button";
import { drawText, textWidth } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import { room } from "../kit/phone/frame";
import { thumbButton } from "../kit/phone/thumb";

export type Play = {
  ui: CanvasUI;
  state: GameUIState;
  controls: PlayerControls;
  actions: GameUIActions;
  menu: () => void;
  map: () => void;
  tip?: ObjectTipState;
  quick?: (i: number) => InventoryItem | undefined;
  /** Draws the message of the moment there. Nothing to say: false. */
  say: (area: Rect, extra?: readonly Message[]) => boolean;
  /** Draws what the followed quest asks for next there, while there is nothing to say. */
  goal?: (area: Rect) => void;
};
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
  if (
    !docked &&
    state.seated &&
    !state.interior &&
    state.shipHud?.afterburner
  ) {
    const boost = corner(150, 70, 60, 56);
    buttons.push({
      id: "afterburner",
      x: boost.x + 30,
      y: boost.y + 28,
      r: 28,
      rect: boost,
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
export type Reading = [KitIcon, string, number, string];
export function instruments(p: Play, readings: Reading[]) {
  const { ui, state } = p,
    a = room(ui),
    right = a.x + a.w;
  const width = Math.min(252, a.w - 116),
    step = (width - 14) / readings.length;
  // All in one size, the largest in which each of them fits.
  let size = 16;
  while (
    size > 12 &&
    readings.some(([, label]) => textWidth(ui, label, size) > step - 22)
  )
    size--;
  drawPlate(ui, rect(a.x, a.y, width, 50), { opacity: 0.9, passive: true });
  readings.forEach(([symbol, label, value, color], i) => {
    const x = a.x + 8 + i * step;
    drawIcon(ui, rect(x, a.y + 8, 19), symbol, { color });
    drawText(ui, label, x + 21, a.y + 9 + (16 - size) / 2, {
      ...{ size, width: step - 20 },
    });
    drawMeterBar(
      ui,
      rect(x, a.y + 35, step - 6, 5),
      Math.max(0, Math.min(1, value)),
      color,
      { segments: 6 },
    );
  });
  if (state.tactical)
    drawIconButton(
      ui,
      "map",
      "star-map",
      "Map",
      rect(right - 106, a.y, 48),
      p.map,
    );
  drawIconButton(ui, "menu", "menu", "Menu", rect(right - 48, a.y, 48), p.menu);
  return a;
}
export function press(controls: PlayerControls, id: ActionId) {
  controls.touchDown(id);
  controls.touchUp(id);
}
export function trigger(p: Play, r: Rect) {
  thumbButton(
    p.ui,
    "phone-fire",
    "Fire",
    "crosshair",
    r,
    () => press(p.controls, "fire"),
    { danger: true, pressed: p.controls.isHeld("fire") },
  );
}

export function speedRect(a: Rect, onTop = false) {
  const tall = a.h > a.w;
  return rect(
    a.x + (tall ? 102 : 262),
    a.y + (onTop ? 129 : tall ? 63 : 3),
    Math.min(206, tall ? a.w - 186 : a.w - 460),
    42,
  );
}

/** The way to the chat stands under the readings: on foot by itself, at the helm in the row of the speed. */
export function chatRect(ui: CanvasUI, seated: boolean): Rect {
  const a = room(ui);
  // Sideways the thumbs begin close under it.
  if (a.w > a.h) return rect(a.x, a.y + 54, 94, 44);
  const down = !seated ? 58 : stripOnTop(ui, a) ? 126 : 60;
  return rect(a.x, a.y + down, 94, 48);
}

export function zones(ui: CanvasUI, controls: PlayerControls, seated: boolean) {
  const a = room(ui);
  const { leftHanded, touchSize } = controls.bindings.settings;
  const speed = speedRect(a, stripOnTop(ui, a));
  return [
    ownPlace(ui),
    ...(seated && speed.w >= 118 ? [speed] : []),
    rect(a.x, a.y, Math.min(252, a.w - 116), 50),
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

/** Keep visible objectives anchored to the world. When the helm covers a
 * destination or its caption, show its bearing instead of hidden brackets. */
export function moveCoveredObjectives(
  ui: CanvasUI,
  framed: FramedMarker[],
  edge: TrackedMarker[],
  avoid: readonly Rect[],
) {
  for (let i = framed.length - 1; i >= 0; i--) {
    const mark = framed[i]!;
    if (mark.kind !== "objective") continue;
    const { box, label } = reticleLayout(ui.width, ui.height, mark.frame, 0);
    const caption = rect(
      label.x - 40,
      label.y - 2,
      80,
      20 * (1 + (mark.lines?.length ?? 0)),
    );
    if (!avoid.some((r) => overlaps(r, box) || overlaps(r, caption))) continue;
    framed.splice(i, 1);
    edge.push(mark);
  }
}
