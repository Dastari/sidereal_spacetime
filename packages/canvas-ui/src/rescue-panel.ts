/** A ship without air (#1563): what keeps its people alive, and the tow that one press calls. The server
 * decides whether it comes. The same lines stand under the death screen and at the top of the picture. */
import { drawButton } from "./kit/display/button";
import { drawPlate } from "./kit/display/hud";
import { drawIcon } from "./kit/display/icon";
import { drawText } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";

export interface RescueState {
  /** The viewer wears the rescue suit now. */
  readonly suit: boolean;
  /** A tow can be called, or comes at this server time (µs since the epoch). */
  readonly tow?: "offer" | { readonly atMicros: bigint };
}
export const RESCUE_H = 78;

/** Exported for tests. */
export function rescueText(
  { suit, tow }: RescueState,
  dead: boolean,
  wallMicros: number,
) {
  const left =
    typeof tow === "object"
      ? Math.ceil((Number(tow.atMicros) - wallMicros) / 1e6)
      : 0;
  return {
    title: dead
      ? "No air aboard. You wake up in a rescue suit"
      : suit
        ? "No air aboard. Your rescue suit holds"
        : "No air aboard",
    tow:
      typeof tow === "object"
        ? left > 0
          ? `A tow takes the ship to a station in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
          : "The tow is here. It waits for a free berth"
        : undefined,
  };
}

export function drawRescue(
  ui: CanvasUI,
  r: { x: number; y: number; w: number },
  state: RescueState,
  dead: boolean,
  callTow: (() => void) | undefined,
  wallMicros = Date.now() * 1000,
) {
  const text = rescueText(state, dead, wallMicros),
    button = state.tow === "offer" && callTow,
    h = button || text.tow ? RESCUE_H : 42;
  drawPlate(ui, { ...r, h }, { accent: palette.gold });
  drawIcon(ui, { x: r.x + 12, y: r.y + 11, w: 20, h: 20 }, "warning", {
    color: palette.gold,
  });
  drawText(ui, text.title, r.x + 40, r.y + 12, { size: 15, width: r.w - 52 });
  if (button)
    drawButton(
      ui,
      "rescue-tow",
      "Call the free tow to a station",
      { x: r.x + 12, y: r.y + 38, w: r.w - 24, h: 32 },
      callTow,
      {
        variant: "primary",
        icon: "home",
        hint: dead ? { action: "interact" } : undefined,
        description:
          "Takes 3 minutes. The ship and everybody aboard come to a free berth of the nearest station. A hit sends the tow away",
      },
    );
  else if (text.tow)
    drawText(ui, text.tow, r.x + 40, r.y + 45, {
      size: 14,
      color: palette.muted,
      width: r.w - 52,
    });
  return h;
}
